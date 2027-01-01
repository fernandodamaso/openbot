# Providers

To add a provider, or to see how a provider signs in on a joined server, read
[Integrations and sign-in](integrations.md#add-a-provider).

## Built-in tool discovery

`agent/tool-catalog.ts` exposes eight direct tools and three discovery tools to every adapter.
Claude uses its native question tool instead of `ask_user`. The direct tools are `ask_user`,
`attach_files_to_response`, `start_task`, `message_task`, `search_memories`, `remember`,
`react_to_user_message`, and `routine_no_update`. OpenCode agents, also a custom agent that runs OpenCode,
get `list_agents` and `send_message` as direct tools too: OpenCode refuses a call in `execute` to a tool
that is not listed before OpenBot sees it, and suggests `message_task` for `send_message` (#46617).
`generate_image`, `generate_video` and `acknowledge_request`, the plan card of **Show the plan before long
tasks**, are behind `tool_call` since #44696. Before that they were direct: Claude did not find
`generate_video` and made a video with ffmpeg, and agents started long work without the plan card (#37741).
`list_media_models` stays behind `tool_call`. The guidance tells an agent with its own image or video tool,
such as Codex `image_gen`, to use that tool. It uses the credits tools only when the user asks for
OpenBot credits, or names a model that its own tool cannot make. When its own tool fails because of its
balance, sign-in or usage limit, the agent gives the reason and asks one time whether to use OpenBot
credits. It calls the credits tool only when the user agrees (#42335). The tool descriptions have this
rule in a short form. The instructions of OpenCode agents have it in full (`OWN_MEDIA_TOOL_FAILED_RULE`):
an OpenCode agent sees its own `generate_image` in its first request, but not `openbot.generate_image`,
so its instructions also say to get the signature with `search` in `execute`. External plugin registration stays with each provider
adapter.

Codex agents also get `download_file` as a direct tool. The Sound plugin of OpenAI gives its WAV and its
`.dat` continuation file as private, temporary links, and its instructions tell the agent to save them
with a tool of this name, which the Codex CLI does not have (#40927). `agent/sound-files.ts` keeps
the links of finished Sound results in memory for each agent. The agent gives only the file ID. The host
downloads the file from the storage hosts of OpenAI, checks its size and its WAV header, and saves it in
`sound-files/` in the agent's workspace. The link does not go to the agent, a log or an error. After a
restart of OpenBot, or when the link ended, the answer sends the agent to `get_audio_result`, not to a
new clip. A resumed Codex thread keeps the tool list of its start, so an older chat finds the tool through
`tool_search` and `tool_call`.

A Claude session of a channel thread also gets `channel_result` and `channel_reply` as direct tools,
and names them in `CLAUDE_CODE_TERMINAL_MCP_TOOLS`. Their accepted call tells the agent to end the
turn with no more text. Without the variable, Claude Code asked the model for a visible answer, and
the agent wrote its result again (#6923). The CLI reads only direct tool names, not a `tool_call`.
The two tools are always loaded (`alwaysLoad`): behind the CLI's tool search the model did not see
them, and it used `tool_call`, as the channel instructions say for a tool that is not in its list.
The model still used `tool_call` for them when it called another channel tool that way (#8416), so a
`tool_call` of these two tools does not run: it gets a failed call that names the direct tool.
Claude gets a refused call of these tools (`accepted: false`) as a failed call, so the CLI still asks
for an answer after it. A refusal that tells the agent to wait and end its turn (`endTurn: true`) is a
result, so the turn ends with no text (#8416). The other providers keep each refusal as a result.
Other threads do not get these tools, so their requests do not grow.

Every Claude session also names `routine_no_update` in `CLAUDE_CODE_TERMINAL_MCP_TOOLS`. Its `quiet`
result tells the agent to end the turn with no text. Without it, the CLI asked again, and after a
teammate's request the agent wrote its result once more in the user's chat (#7465). Each other result
of the tool (`shown`, or a refusal) reaches Claude as a failed call, so the CLI still asks for the
answer that someone waits for.

Every Claude session also names `react_to_user_message` in `CLAUDE_CODE_TERMINAL_MCP_TOOLS`. OpenBot
accepts a turn that has only a reaction (#12401), but the CLI asked for a visible answer, and the agent
wrote a text that nobody wanted (#13870). The variable does not end the turn, so an answer after a
reaction still shows. A refused reaction is a failed call, and the CLI still asks for an answer. The tool
is always loaded, because a tool search before the reaction counts as another step.
The CLI looks at all calls of the turn, so after a reaction, other steps and no text it does not ask
again. There the client asks (`#askForAnswer`): when a step came after the last text, it sends one hidden
message and keeps the turn open. Do not use a Stop hook for this: with one, newer CLIs end each turn with a
`stop_hook_summary` row, and the history reader then lost the turns after a compaction.
When the agent still writes nothing, OpenBot shows its no-answer notice.

After an accepted call of these quiet tools, a `PostToolUse` hook adds a short note (`noteAfterQuietCall`,
#41921). Without it, the tool result is the last row of a turn that ends with no text. When OpenBot
resumes such a session, the CLI then adds "No response requested." as an answer of the agent
(anthropics/claude-code#109781), and the agent reads it as its own mistake. The note does not end the
turn, so a later text still shows. A failed call gets no note. Claude Code saves the note as an
`attachment` row, so the history reader takes the last message that has only attachment rows after it
as the end of the conversation.

`tool_search` uses local keyword matching. Exact names come first, then word matches, with stable
catalog order for ties. It returns five results by default and at most ten. It accepts `queries`, or
one `query` string, because models often send one string. `tool_search` and `tool_describe` ignore a
blank field, because in strict tool mode a model must send all the fields. Up to three strong results, an exact name or
queries that contain each word of the tool name without its namespace, include the original schema and guidance, so the agent can call them
without a describe step. Each model step sends the full context again, so one step less saves more
input than the added schema costs. A query word that is only in the namespace, or one shared verb
such as "read", does not make a result strong. The other results have a short description only. When a
strong result is an `openbot_browser` tool, the results also include `openbot_browser.run_script` with its
schema. Agents search for the single actions that they know, such as click, and otherwise do not find the
multi-step tool (see [Browser](browser.md)). The instructions tell the agent to reuse schemas it has.
The agent can request up to ten missing schemas in one `tool_describe` call. It can group independent
file reads in one command or model response. Each approval stays separate. A search with ready schemas, and each
`tool_describe` result, starts with a `call` note: the tools are not direct tools, so run them with `tool_call`.
Claude loads its own deferred tools with a search and then calls them directly, and it called a found
`openbot.list_workflows` as `mcp__openbot__list_workflows`. A search that names a workflow does not get the
browser note. `tool_describe` accepts `names`, or
one `name` string, and returns the original schemas for up to ten qualified names, plus guidance from
`agent/tool-guidance.ts`. Identical guidance appears once per response. The initial catalog lists
names without schemas.

`tool_call` accepts `{ name: "namespace.tool", arguments: { ... } }`, and `tool` as an alias of `name`, because
a refused call costs a model step. The router resolves only
original built-in names. It preserves the request, thread, turn, and call identifiers and the abort
signal, then enters the same dispatch as a direct call. Existing decoders, secure browser input,
approval cards, image results, cancellation, and message idempotency remain at their existing owners.
A discovery tool cannot call another discovery tool. Old direct calls still reach their handlers.

The visible definitions are part of the existing tool configuration fingerprint. A catalog change
uses the existing session replacement or resume path; it does not reset the agent or its visible
conversation. Claude builds its SDK MCP server from the same visible definitions. ACP, Pi, and Muse
receive them through the local MCP bridge.

`agent/developer-instructions.ts` puts stable rules first, profile and workspace settings next,
and memories last. Detailed browser, administration, routine, hosting, data, and visual guidance
loads through `tool_search` or `tool_describe`. Essential secret handling and untrusted-content rules stay in the
permanent instructions. Each rule has one place: the Vault, wait, and memory-selection details are in
their tool guidance or descriptions, and the teammate reply format and the rule against
acknowledgement loops come with each teammate message (`agent/delivery-content.ts`). ACP and Muse still insert these shorter instructions on each normal turn.
Retention after compaction is not assumed. Compaction thresholds are unchanged.

`bun run check:agent-context` measures the instruction text, the visible tool definitions, the
catalog, and the guidance in bytes, and fails when one of them grows. See
[Agent context budget](../development-checks.md#agent-context-budget). Schemas and guidance loaded
later add context and can add model steps. Provider prompts, external plugins, caching, billing, and
native model serialization are outside this measurement.

Claude Code adds its own system prompt, tools, and skill listing to each Claude request.
`claude-client.ts` turns off the bundled skills that cannot work in an OpenBot agent, lists the
bundled coding skills by name only, and turns off Remote Control, commit attribution, and the tools and
agent types made for a Claude Code host (`CLAUDE_HOST_TOOLS`). These flag settings come before the
user, project and local settings, so the client leaves out a skill override for a user or project skill
of the same name, and each key that a settings file that the query loads sets. Git instructions and the built-in
`general-purpose`, `Explore`, `Plan` and `web-fetch` agents stay. `bun run bench:claude-prompt-settings`
runs real Haiku turns and reports the prompt tokens, tools, and skills of each settings variant in
`.openbot-build/claude-prompt-settings-bench/report.json`. `bun run smoke:claude-agent` runs one agent
session through the core tools, a subagent, a skill, a deferred tool, and a commit, and writes
`.openbot-build/claude-agent-smoke/report-setup-<on|off>.json`.

The Claude model list is the CLI's own `supportedModels()`. Anthropic sends that list for each account, and for
some Claude Pro and Claude Max accounts it has no Opus model, although the CLI runs one that is named. When the CLI's
first answer says "Claude Pro", "Claude Max" or "Claude Ultra" (the CLI's name for some Max 20x accounts) on Anthropic's
own API and the list has no Opus model, `claude-client.ts` adds the Opus versions of `FALLBACK_MODELS` whose Sonnet
version is in the list. It adds nothing for another plan (an owner can limit the models of Team and Enterprise), an API key, another
API address or a user's `availableModels` setting. A refusal of such a model is an ordinary turn error.

With `CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY` on, the CLI answers from its saved gateway list and asks the gateway
in the background. `claude-client.ts` gives the first list at once and keeps that CLI open for the CLI's own limit (3
seconds, or `CLAUDE_CODE_GATEWAY_MODEL_DISCOVERY_TIMEOUT_MS`). Then it reads the list again with `reinitialize()` and
sends `openbot/claudeModels/listed` when the list changed (#45637).

Some Claude models write a longer progress update as a `thinking` block directly before the tool call that it
introduces ([progress updates](https://platform.claude.com/docs/en/build-with-claude/thinking/progress-updates)).
`claude-client.ts` holds the text of a `thinking` block until the next block starts. Before a tool call, the text
becomes a progress message (`<turn>:narration:<n>`), as text between tool calls does. In all other positions it goes
to the thinking group. The rule applies only when the model name in `message_start` matches
`CLAUDE_THINKING_UPDATE_MODELS`; add each new model that sends these updates.

On Anthropic's own API, OpenBot starts Claude Code with `--thinking-display summarized`, so the thinking group shows a
summary of the private reasoning. Then the position of a block does not tell an update from reasoning.
`claude-progress-note.ts` reads the kind of the block from its `signature`, as Claude Code does: a base64 protobuf
message with the text `narration` or `thinking` in field 2, 1, 8. Anthropic does not document this format. Only a
block with the kind `narration` becomes a progress message. A block with no known kind goes to the thinking group,
never to the chat. Text before reasoning gets the same `:aside` id as text before a hidden thinking block. OpenBot does
not request summaries for Bedrock, Vertex or another API address, because the signature can be missing there, and the
rule of the position applies. A `showThinkingSummaries` value in a settings file that the query loads wins.
Claude Code 2.1.232 ignores that setting when OpenBot runs it, so OpenBot uses the flag.

The history import uses the same kinds. It leaves out an update that the chat already shows as a progress message or
in the thinking group of an older chat. `bun --conditions=browser scripts/claude-thinking-boundary-e2e.ts` tests this
with a stand-in CLI, and with `--gateway` for another API address.

Anthropic returns only a summary of an update, and that summary sometimes starts with "Claude writes:".
`claudeUpdateText` removes this label from the live progress message and from an imported update. The import also ignores
the label when it compares texts, because an older release stored it.

The text of such an update is a summary of one or two sentences, and it can be empty. The full text does not reach
OpenBot, so an explanation before a question, confirm or key card was lost (#20111). Claude agents have the
`openbot.show_message` tool for text that the user must read before a card (`claude-show-message.ts`).
`claude-client.ts` shows its `text` word for word as a progress message, with no step for the call, and the history
import does the same. Other providers send the text before a tool call in full and do not have this tool.

Text before a hidden or redacted thinking block gets the id `<turn>:narration:<n>:aside` when more text follows. A
Natural chat shows it only when the turn has a later note. The text above a waiting question card uses the same rule
in both styles and in channels, so the user can read the explanation before the answer. The agent dock keeps its own
rows for the Classic style and for channels.

A note that Claude starts before it reads a message that joined the turn gets the id
`<turn>:narration:before:<messages>:narration:<n>`. `<messages>` has the first 6 characters of the id of each message
that Claude had not read, with a dot between them. It names at most 5 messages, because an id has at most 128
characters, and ends with `more` when there are others. A note with `more` is not a reply to any message. The host knows this from the `command_lifecycle` events of Claude
Code. Claude does not always read messages in the order of their arrival: a message from a person can go before a
teammate message that waits. The Classic style shows the first note that Claude starts after it read a message that the
user sent during a turn (`steerAnswerNoteIds`). The id keeps the start that the history import reads and the end that
released clients show. A released client can leave an `:aside` note in the steps when only one of that note and the
later note has the new id.

Claude can write one more message in the same turn after a reply that ended with `stop_reason: "end_turn"`, for
example when a Stop hook returns `additionalContext`. Claude Code sends no message for that hook. When thinking or a
tool call comes before the new text, `claude-client.ts` closes the ended reply as a progress message with the id
`<turn>:narration:reply:narration:<n>`, and the Natural and Classic styles show it. The id keeps the start that the
history import reads and the end that released clients show. When only text follows, both texts stay one reply with an
empty line between them, so chat apps, teammates, workflows and routines get the full text, and the history import
finds that reply by the same separator. A follow-up that is only a silent marker (`NO_REPLY`, `[SILENT]` or
`[[no-update]]`) is left out of that reply, because this marker on the last line would keep a chat app from posting
the answer. An ended reply that is only a silent marker stays in the steps, with the id `<turn>:narration:<n>:silent`. A blocking
Stop hook (`Stop hook feedback:`) still makes a normal progress message, because Claude writes the reply again.

Gemini (Antigravity) sends no event when it reads a message that joined the turn, but it sends one `usage_update` for
each model response. A message that arrives while no tool holds the turn and the last response has not ended is read by
the response after the one in progress (`#responseInProgress` in `acp-client.ts`). The notes of the response in progress
get the id `<turn>:before:<messages>:assistant:<n>`, with the same `<messages>` as above, so the Classic style does not
take them for the reply. The mark ends at the next tool call, or at the first new text or thought after the
`usage_update`. When the response in progress ended with no tool call, its text is the answer to the earlier request and
stays a reply of its own. A CLI before 1.5.28 sends no message ids, so OpenBot cannot know where a text ends: its notes get
no mark, and the Classic style shows the first note. Released clients read the end of the id and show the first note, as before. Other ACP agents
and Codex do not get this mark.

"Use my Claude Code setup" (`settingSources` in `claude-client.ts`) is off by default, also after an
upgrade. The user's agents, skills and plugins make each request of each agent larger, and a user
with many agents pays for that on each turn. Do not turn the default on again.
`scripts/home-agent-skills-e2e.ts` tests the setup on.

A `deny` rule in a Claude settings file wins over Full access: Claude refuses the command before it asks
OpenBot, and its text names no rule. `claude-permission-rule.ts` then gives the agent a note with the rule
and its file. It uses the `PostToolBatch` hook, because Claude runs no other tool hook after such a refusal.

When the user sets `ENABLE_TOOL_SEARCH=auto` and Claude uses the first-party API, OpenBot sends
`true`. Below its token threshold, `auto` turns tool search off, and each request then carries all
tool schemas. Claude Code can also defer the tools of an SDK MCP server, the direct OpenBot tools
included, behind its own `ToolSearch`. Then the model needs one more request to find a tool, or it
does not find it. When a feature depends on an agent that calls an OpenBot tool, make the tool direct
(`DIRECT_NAMES` in `agent/tool-catalog.ts`), set `alwaysLoad` on it for Claude, and give the exact
argument names in the instructions, because the model guesses them. Agents seldom search for a tool
that is only behind `tool_call`. To check, count the `ToolSearch` calls in the bench transcripts.

Claude Code checks each tool in a `tools/list` answer. Before 2.1.349 it can refuse the full list for one
bad tool, and the app then shows as connected with no tools (#31383). Later versions leave out only the
bad tool and say nothing. Before a chat starts, `McpToolCheck` thus reads the tool list of each HTTP app,
with a limit of 5 seconds, and keeps the result for 30 minutes. `claudeAcceptsMcpTool` holds the rule. It
was measured with Claude Code 2.1.309 to 2.1.358: from 2.1.326, `null` in an optional field counts as not
set. When Claude refuses a tool, a notice names it. From 2.1.349 the app keeps its direct path. For an
older version, `mcp-tool-filter-relay.ts` takes the tool out of the list. The relay is on `127.0.0.1`, so
with a proxy OpenBot adds that address to `NO_PROXY` in the flag settings. Claude compares its
`allowedMcpServers` and `deniedMcpServers` rules with the address that it gets, so a relay would hide the
app from them. With such rules, or when OpenBot cannot read them (`claudeHasMcpServerRules`), there is no
relay and no notice. Claude also reads `.claude/settings.local.json` at the root of the Git repository and in
the main checkout of a worktree, which `resolveSettings` does not. OpenBot thus reads that file in each folder
above the agent, and uses no relay when `.git` is a file. The app also keeps its direct path when all its tools are good, when the check is slow
or fails, and when it redirects to another address, which the relay does not follow. Local (stdio) apps are
not checked, because the check would start a second copy of the program.

A toolless Claude call (`generateTextWithoutTools`) sends a plain system prompt and no tools in place
of the `claude_code` preset. It also works with a subscription sign-in. Background calls use the
lowest effort of the model above `none` (`withBackgroundEffort`). `scripts/background-call-bench.ts` measures the toolless
calls of Claude and Codex.

Pi adds its own system prompt, tools, and skill listing to each request of the Pi-based providers
(`pi`, `inception`, `deepseek`, `openrouter`). The MCP extension of `pi-mcp.ts` removes Pi's `<docs>`
section, which gives the paths of Pi's own documentation, from the copy of the messages that each
request gets (`context_with_system`). It also adds a note to each result of Pi's own `tool_search`
(`tool_result`): the note sends the agent to OpenBot's `tool_search` for OpenBot and browser tools. On
an empty result, the note also says that the tools that an earlier search loaded stay loaded and are
called by name, because Pi's search does not show them again. OpenBot's own `tool_search`,
`tool_describe` and `tool_call` do not have the tools of the user's MCP servers. When an agent asks one of
them for such a tool, the extension loads the tool in Pi (at most 8 for each call) and tells the agent to call
it directly. A search that names a server loads the tools of that server: the tools that match the other words
of the search come first, then the rest. A search that names no server loads none. `tool_call` does not run the tool itself: a direct call uses the connection that Pi has, so a
local server keeps its state and the server can still ask the user to confirm. While the
server connects, the extension waits for it for at most 5 seconds (Pi 1.10 and later). A tool with a parameter
name that model providers refuse is not loaded, because it would make each later request fail.
Pi refuses an object or list argument that a model sends as JSON text before the MCP server gets the call.
The extension changes such text to the object or list before Pi checks it (`message_end`), only when no
choice of the parameter's schema accepts the text. `scripts/pi-mcp-tool-call-e2e.ts` tests this. A prompt returned from
`before_agent_start` would also drop the `<mcp_servers>` section that names the user's deferred
servers. The OpenBot bridge hides
`request_api_key` and `suggest_marketplace_app` from Pi (`PI_SEARCH_ONLY_OPENBOT_TOOLS`). The agent
finds and runs these two tools through OpenBot's `tool_search` and `tool_call`. They are `hidden`, not
`deferred`: a deferred tool adds Pi's own `tool_search` and an `<mcp_servers>` line. `ask_ui` stays
declared for its confirm card. The user's Pi settings, extensions, and skills stay, and a user extension
can still change the prompt. `bun run bench:pi-prompt-settings`
runs real Mercury turns and reports the system prompt sections, tools, and prompt tokens of each
variant in `.openbot-build/pi-prompt-settings-bench/report.json`. `bun run smoke:pi-agent` runs one
agent session through the core tools, a commit, and a hidden tool, checks each request, and writes
`.openbot-build/pi-agent-smoke/report.json`.

Codex adds its own base prompt, tools, and skill listing to each Codex request.
`agent/codex-prompt-settings.ts` turns off `features.tool_suggest` and `features.recommended_plugins`,
also when the user's `config.toml` turns them on: their `list_available_plugins_to_install` and
`request_plugin_install` offer Codex plugins and ChatGPT apps that OpenBot cannot install, and the agent
then tells the user about a prompt that never shows (#8515). It also turns off the skills about the Codex
app (`CODEX_UNFIT_SKILLS`). This includes `visualize:visualize` of the `visualize` plugin: its chart
reference (`visualize{"path":…}`) shows only in the Codex apps, so an OpenBot agent shows a chart in
the ways that OpenBot draws, such as `html_render` (#17594). The thread value of `skills.config`
replaces the whole list, so the user's own entries go first and OpenBot adds only the skills that no
entry names. On Codex 0.166 and GPT-6 Luna these settings remove about 1,050 input tokens from each
request: `request_plugin_install` about 430
and the five skills about 620. Skill descriptions (about 2,950 tokens) and image generation (about 600)
stay, as agent capabilities. `bun run bench:codex-prompt-settings` runs real turns and writes
`.openbot-build/codex-prompt-settings-bench/report.json`. `bun run smoke:codex-agent` runs one thread
through `update_plan`, the shell, `apply_patch`, a subagent, a skill, a deferred OpenBot tool, Codex's
own web search, and a commit, and writes `.openbot-build/codex-agent-smoke/report.json`.

Codex shows each file field of a ChatGPT app (`codex_apps`, `openai/fileParams`) to the model as a local
path. It uploads the file at that path and gives the app a link. Codex adds this to the app's own text for
the field, and does not remove app text such as "injected automatically, must not be constructed
manually". The agent could then refuse the upload and ask the user to attach the file, also when it was
attached (#43395). One sentence in the Codex part of `developerInstructionParts` tells the agent to pass
the path. It names only `mcp__codex_apps__` tools, because Codex uploads nothing for other MCP servers.

Codex `thread/resume` ignores `developerInstructions`, and `thread/inject_items` only adds items. So
the context that can change during a session, such as memories and section teammates, goes with each
turn (`turnContext` in `app-server-client.ts`). A resume also sends `CODEX_FEATURES_CONFIG`: without
it, the goal tools come back and the cached prompt prefix changes. `scripts/codex-turn-context-e2e.ts`
tests this with a fake model.

A Codex session also stays when the agent's name, title, description, `AGENTS.md`, prompt settings
or the shared instructions change. Before, each of these changes started a new session: the prompt cache was
lost, and the model got only excerpts of the chat. The start instructions stay in
`developerInstructions`, and the next turn gets the current text in `<openbot_agent_context>` or
`<openbot_agent_instructions>`, only when it is different from the text of the session start:

- The block says that it replaces the profile and settings rules of the start text (`REPLACES_START_CONTEXT`).
  Without this line, Codex models still follow a rule that is off now, because the start text keeps it.
- The session's file in `provider-toolsets` has a state for the context (third line) and for the instruction file
  (fourth line): the hash of the start text (`start:<hash>`), or `changed` after the first difference. `start` alone is a
  session of an older version. A text that changed goes again after an OpenBot restart and after a
  compaction, because Codex then puts its start instructions back.
- Codex reads `AGENTS.md` itself when it loads a thread, and adds a changed file to the end of the chat
  (checked with 0.180.0). It does not see a change while the thread stays loaded, so OpenBot sends it. It
  also does not know the blocks that OpenBot sent. So OpenBot sends a changed file again after a restart, and
  the model can get it twice.
- A change of access, folders, memory provider, MCP servers or visible tools still starts a new session,
  because it changes the sandbox or the tools.

`scripts/provider-session-reuse-e2e.ts` (`codex-profile-change-keeps-session`) and
`scripts/codex-turn-context-e2e.ts` test this.

Codex keeps its own inline web search (`web__run`, about 2,450 tokens in each request). Agents on a
provider with no web search of its own (the Pi-based providers and custom ACP agents) get the deferred
`openbot.web_search` instead (`AgentService.searchWeb`; `OWN_WEB_SEARCH_PROVIDERS` in
`agent/tool-catalog.ts` lists the providers whose CLI searches). It
runs one side Codex thread that can only search the web (`generateTextWithoutTools` in `webSearch` mode)
on the Codex sign-in of this computer, and returns a short answer with source URLs. A search has two
requests, about 13,500 input tokens on GPT-6 Luna. The side thread turns off the permissions,
environment, collaboration and skill texts (about 2,060 tokens in each request), and all toolless
threads set `agents.enabled = false`: the model catalog turns on the multi-agent tools for each GPT-6
model, and only this key turns them off (about 1,560 tokens). The other side requests with no tools, such
as the finish check and the memory review, also turn off the permissions, collaboration, skill and plan
texts, and keep the environment text for its date (`TEXT_PROMPT_CONFIG`). On Claude, a side request that makes one
text call also sets `DISABLE_PROMPT_CACHING` (`promptCache: false`), because nothing reads its cache and a
cache write costs 1.25 to 2 times the input price. Meetings, web searches and structured answers keep the
cache. `bun run test:claude-side-request-cache` checks it. `bun run bench:codex-web-search` (writes
`.openbot-build/codex-web-search-bench/report.json`) compares both on a Codex agent, in a chat of seven
turns with three searches: `openbot.web_search` used 7% fewer input tokens but 8% more uncached tokens,
because the first request of each side thread misses the prompt cache, and each search turn took 9.5 to
12 seconds against 4 to 6 seconds inline. Both gave the same answers. For that reason a Codex agent does
not get `openbot.web_search`.

For version-specific API or library code, OpenBot asks agents to check the local types or
documentation that matches the version. If these sources do not confirm the fields and values,
the agent should use its existing web search to find the official documentation or source.
The agent should use only public search terms, follow offline requests and identify details
that it could not verify. This instruction does not change the provider's search settings.

### Automatic API references

For every provider, the host checks a single coding request in the agent's main chat for
a supported package and an exact version. It skips offline requests, slash commands, batches,
resumed work, channels and routines. For Codex, the host also checks that web search is set
to live. For other providers, the host makes the request directly without a Codex account
or a provider search tool. It does not read their native search settings.

The host passes the excerpts as context for that turn. It keeps the original user message
in OpenBot chat history. `openbot.web_search` does not use the lookup. It always runs the
usual search process, so an agent can find details that the excerpts do not contain.

[The lookup](../../src/backend/agent/api-reference.ts) reads TypeScript declarations from
the public npm archive for the requested version. It reads `.d.ts`, `.d.mts` and `.d.cts`
files and skips duplicate declarations. It supports `openai`, `@anthropic-ai/sdk`,
`stripe`, `@slack/web-api`, `@octokit/rest`, `@supabase/supabase-js`, `discord.js`, `zod`,
`viem` and `ethers`. A request to disable semantic search in API parameters can still
use this lookup. An instruction to avoid web search or work offline takes precedence.

The host removes the package name, version and common coding terms from the search text.
It checks for a match outside documentation comment lines. At least one candidate must
match two terms, or one term of six or more characters for a short query of up to four terms.
The host gives priority to identifiers and field names that match the request. It selects
one module format per file and can include short string choices from a type alias in the
same file. These checks use text matches. They cannot establish that the excerpts contain
every field or that a value is valid. When there is no relevant match, automatic lookup
adds no context.

For `@octokit/rest`, the host reads public npm metadata for that release and follows
`@octokit/plugin-rest-endpoint-methods` and `@octokit/types` to `@octokit/openapi-types`.
It selects the latest compatible stable version for exact, caret and tilde dependencies
with a positive major version. The host checks only those four package names. It does
not follow URLs in the metadata or read a project lockfile. A local installation can
have an older compatible version. The host selects the request parameters and JSON
body for the named operation when it finds a matching declaration.

For Telegram Bot API requests it uses the public reference page only
when the current version matches. The source receives only the public URL. The host ranks
excerpts locally and sends them to the model as untrusted context for the turn.
It does not install or run the package. The lookup has a 4.5 second limit.
If there is no match or the lookup fails, the turn continues with the usual search tools.

### API coding benchmark

Run `bun scripts/codex-api-bench.ts` to check the task fixtures offline. Add `--live` to run
the 20 tasks through the OpenBot agent service. Each task uses a new agent and database.
The default provider is Codex with GPT-6 Luna, low reasoning effort and live web search.
The benchmark disables the shell and browser for Codex. By default the agent service
automatically gets API references. The agent can still search for missing details.
Use `--live --native` to let the agent choose when to search without the automatic lookup.

Use `--provider=claude`, `--provider=grok` or `--provider=antigravity` with a local sign-in
to run the same checks with Claude Sonnet 5.6, Grok 4.7 Build Fast or Gemini 4 Neon.
For example, run `bun scripts/codex-api-bench.ts --live --holdout --provider=grok`.
These runs use the model's default reasoning effort. The benchmark declines requests for
interactive approval. It limits Grok's built-in tools to web search and fetch. It permits
Grok to read the public npm registry, unpkg, jsDelivr and raw GitHub files. If a declined
request interrupts the turn, the task counts as a failure. A connection or sign-in error
stops the run. Resume from the last saved report after the provider is available.
Tool availability and reasoning effort can differ between providers. The summary omits
cost and native search counts when the provider does not give comparable usage data.
Compare the scores for tasks with and without a reference separately. The two groups
contain different tasks. To measure the effect of the lookup, run the same provider
and task set again with `--native`.

The [20 tasks](../../scripts/codex-api-tasks.ts) use the published types for
[`openai@7.74.1`](https://www.npmjs.com/package/openai/v/7.74.1),
[`@anthropic-ai/sdk@1.21.0`](https://www.npmjs.com/package/@anthropic-ai/sdk/v/1.21.0),
[`stripe@23.3.0`](https://www.npmjs.com/package/stripe/v/23.3.0) and
[Telegram Bot API 10.5](https://core.telegram.org/bots/api-changelog#november-22-2026).
Use `--unseen` to select 16 tasks from eight other SDKs. To compare the two search modes,
run `bun scripts/codex-api-bench.ts --live --unseen` and then
`bun scripts/codex-api-bench.ts --live --unseen --native`. The two runs use the same
prompts, model, input pairs and checks. Each task starts with a new agent. No task installs a
package or calls the target API. The first run uses automatic retrieval where available.
Both runs allow the agent to search. A task counts in the total even if no excerpt was available.

The [second set](../../scripts/codex-api-tasks.ts) has two tasks per package. It covers
[`@slack/web-api@8.8.0`](https://www.npmjs.com/package/@slack/web-api/v/8.8.0),
[`discord.js@14.28.1`](https://www.npmjs.com/package/discord.js/v/14.28.1),
[`@supabase/supabase-js@2.120.0`](https://www.npmjs.com/package/@supabase/supabase-js/v/2.120.0),
[`viem@2.58.13`](https://www.npmjs.com/package/viem/v/2.58.13),
[`@octokit/rest@22.0.1`](https://www.npmjs.com/package/@octokit/rest/v/22.0.1),
[`zod@4.6.7`](https://www.npmjs.com/package/zod/v/4.6.7),
[`ethers@6.17.0`](https://www.npmjs.com/package/ethers/v/6.17.0) and
[`resend@6.45.0`](https://www.npmjs.com/package/resend/v/6.45.0).
The two Resend tasks check behavior outside the automatic lookup list.
The Octokit checks use the request fields from
[`@octokit/openapi-types@30.0.0`](https://www.npmjs.com/package/@octokit/openapi-types/v/30.0.0).
The pinned REST SDK resolves to [27.0.0](https://www.npmjs.com/package/@octokit/openapi-types/v/27.0.0).
That declaration lacks the `return_run_details` field that the `workflow-run` check expects.
Keep this task in historical comparisons and report the score without it separately.
The `assistant-search` check requires an explicit `content_types` field even though
[Slack defaults to messages](https://docs.slack.dev/reference/methods/assistant.search.context/).
The checks compare the returned objects exactly. They do not measure equivalent server behavior.
In a direct run, a retrieval status of `failed` means the agent received no excerpt.
This includes skipped requests. A status of `used` means the agent received an excerpt.
It does not tell you if the excerpt contained the needed fields.

Use `--holdout` for the [third set of 16 tasks](../../scripts/codex-api-tasks.ts).
Run `bun scripts/codex-api-bench.ts --live --holdout` and then
`bun scripts/codex-api-bench.ts --live --holdout --native`. Compare the two groups separately.

- The odd-numbered tasks use eight packages outside the automatic lookup list. The packages are
  [Notion](https://www.npmjs.com/package/@notionhq/client/v/5.35.2),
  [Amazon S3](https://www.npmjs.com/package/@aws-sdk/client-s3/v/3.1190.0),
  [Pinecone](https://www.npmjs.com/package/@pinecone-database/pinecone/v/10.0.0),
  [SendGrid](https://www.npmjs.com/package/@sendgrid/helpers/v/8.0.0),
  [Mapbox GL JS](https://www.npmjs.com/package/mapbox-gl/v/3.37.0),
  [Sentry](https://www.npmjs.com/package/@sentry/core/v/11.27.0),
  [Algolia](https://www.npmjs.com/package/@algolia/client-search/v/5.67.0) and
  [Google Gen AI](https://www.npmjs.com/package/@google/genai/v/3.9.0).
  The agent can choose to search in both runs. A difference in this group alone does not
  measure an effect of automatic lookup.
- The even-numbered tasks use other parts of six SDKs from the second set. They cover
  Slack canvas edits and bookmarks, GitHub check annotations and review comments,
  Discord invites, viem block subscriptions, Zod datetime validation and ethers log filters.
  The GitHub checks use the declarations from OpenAPI types 27.0.0.

QuickJS runs each function with the example input and a second input that the model does not see.
Both results must match the specified request fields. The benchmark makes no calls to the target APIs.

The script saves each result in `.openbot-build/codex-api-bench/report-<timestamp>.json`.
Use `--report=<path>` to check the saved replies and print the totals offline.
The full score uses the live checks made before redaction. If redaction prevents execution,
the separate `replay` count excludes that task and lists its ID under `skipped`.
Add `--live` to finish an interrupted run in a new report. The Codex report counts completed
web search calls. Turn time includes search and excludes startup. Cost estimates use
OpenBot token rates and exclude search fees. The totals include lookup time. The lookup needs no
extra model request. Each row keeps the lookup time, source and status in `retrieval`. Replay and resume use the provider, model, mode and task set in the saved report.
Reports without a `suite` field use the original 20 tasks.

## History retrieval and replacement sessions

A replacement provider session receives a handoff of at most 32,000 characters, including headers
and message identifiers. The budget reserves 24,000 for recent messages, 4,000 for older excerpts,
2,000 for captured work steps, and 2,000 for instructions and references. Unused space can hold more
recent text. Large latest user and assistant messages keep their start and end. Excerpts are not
semantic summaries. Handoff construction stops reading pages when its packet is full and does not
start old provider processes to get work steps. When a Codex session replaces a Codex session that
has no saved work steps, the running Codex App Server reads them from its history.
Existing stored conversations and summaries remain.

Two deferred tools recover omitted text without model calls for search or summarization:

- `history_search` searches the calling conversation, with five results by default and ten maximum.
  A query can also match the redacted name and MIME type of a file attached to the message, together
  with its text. Each result lists the attached files, as `history_read` does.
  A query can also match a saved tool name, its status and its redacted error in the same step.
  `matchedTools` gives up to three matching steps, completed steps first. Message offsets still
  refer to the chat text. Search reads the trace on the message and does not open provider files.
  A turn with no visible answer, such as a quiet routine run, saves its trace on a commentary message
  that history hides. Search then matches that trace on the newest prompt of the turn
  (`hiddenTraceForPrompt`) and never returns the hidden message. A continued turn has no prompt of its
  own, so neither search nor `history_read` finds its hidden trace.
  Each excerpt is at most 400 characters. Its serialized tool result is at most 8,000 characters.
  A query can also match a progress note: text that the agent wrote to the user inside a turn, before
  its answer. The entry has a `progress` hint. Thinking, a streaming or empty note, and the notes of
  the turn that runs now stay out (`AgentHistoryQueries`, with the ID rules of
  `conversation-narration.ts`). One call scans up to 2,000 messages, in slices of 200 messages and at
  most 1,000 progress notes between them, and other work runs between two slices. It stops when it has
  `limit` matches. A search of all chats shares the 2,000 messages, with at least 200 for each chat.
  `searched` gives the number of messages read. `partlySearched` gives the `taskId` of each other listed
  chat that has older messages or more matches, and `nextCursor` continues the current chat. A search with
  no match that did not reach the start of each chat says that it is not finished.
- `history_read` returns recent messages, a named message, or a page before a returned cursor or
  a returned `messageId` of the same conversation.
  A read of one visual reply by its `messageId` gives the page title and then the text of the page
  (`visual-page-text.ts`); a page with no text outside its scripts gives its source. In a list, a
  visual reply has only its title and a `page` hint.
  A list leaves out progress notes, so a turn with many notes does not hide the user's messages. A
  read by `messageId` opens one. `includeWorkSteps` gives the notes of the turn as `note:` lines, in
  order with the tool steps. A saved capture can have cut or dropped a note; the full text then comes
  from the database, and a dropped note goes first.
  It returns ten messages by default and twenty maximum, within a 16,000-character serialized result.
  `nextOffset` continues a large message. With `includeWorkSteps`, `nextWorkStepsOffset` can be passed
  as `workStepsOffset` to continue a large or heavily escaped capture. Captures contain selected work
  steps, not raw provider reasoning or full tool results. Missing or corrupt captures do not block chat.

New captures use `provider-work-steps/v2` and the unique database session ID. Two providers can
use the same native session and turn IDs without sharing captures. Legacy capture files have no
ownership record. They remain on disk while their sessions remain recorded, but are not served as
history or handoff evidence. A new capture restores work-step access; saved chat text is unchanged.

The router requires an exact native-thread binding and the loaded client. It never falls back to
the personal conversation. Database reads check thread ownership and canonical conversation order.
The latest context-reset marker excludes earlier messages. Cursors name a stored anchor and the
current reset; supplied ordering values are not trusted. File reads are followed by another check
of reset, message existence, and message content. Channel history continues through `channel_history`
and its assignment checks. Messaging history stays within the current link's execution thread.

Claude model and effort changes use its live setters at the next turn, without replacing the
native session or restarting its query. Standing instruction or access changes retain the existing
refresh path. No-op profile saves do not unload sessions. Logs count provider-session starts by
reason and Claude configuration restarts, without conversation text.

When a new Bun is ready, `refreshAfterToolRuntimeReady` closes the idle sessions and keeps them. The
next message resumes the same session with the current MCP servers (#41968). A session with running
background work stays open, and the refresh waits for the work to end. An app, skill or access
change that waits for the same chat wins, in both orders, and starts a new session. Codex always
starts a new session. Kimi does so when its saved MCP set differs, because the set has the Bun folder.

Memory refresh behavior remains unchanged. The Codex fake-provider test proves that updated
instructions are sent on resume; it does not prove native model adoption. Claude prompt snapshots
stay off so they cannot freeze changed profile or memory text.

## Background memory review

`agent/memory-review.ts` reviews an agent's memories in the background. Each conversation has its
own count: the agent's own chat and each side thread. A review starts after 20 completed turns of a
conversation, after 15 minutes with no turn in a conversation that has 3 or more new turns, when
the user clears the chat, and when a side thread with new turns closes. Turns of channels,
messaging threads and routine runs do not count. A turn in which the agent changes its memories
itself starts the count again. While skill learning is not Off, the next review still reads that
turn, because a saved memory does not hold how the agent did the task; with Off, the turn moves the
last reviewed message. A deleted side thread is not reviewed, and its running review ends.
The counts and the last reviewed message are in memory only; after a restart, a review reads the
latest messages.

While reviews run (Memory review is not Off), the developer instructions tell the agent to apply a
correction of how it does one kind of task without a memory call or a word about saving it, unless
the user asks it to remember: the review keeps it, as a skill or, with skill learning Off, as a
memory. `ThreadLifecycle` reads `memoryReview()` at each start and resume of a session. A smoke run
measured the correction turn at about 20,000 input tokens in one request, against about 63,000 in
five requests when the agent saved the memory itself.

The number of turns is a setting of the server that runs the agents: Server settings > Memory >
Memory review, with 10, 20 (the default) or 40 turns, or Off. An owner or admin of a joined server sets
it through `memory-review-v1` (see [servers.md](servers.md)). Main owns
`openbot-memory-review-v1.json` (`MemoryReviewPreferenceStore`) and passes
`memoryReviewInterval()` to the agent service, which reads it at each use, so a change applies from
the next turn. Off starts no review of any kind: not after turns, a pause, a clear or a closed side
thread. The counts continue while it is off, so the first turn after it is on again can start a
review.

The review is one profile-client generation without tools, on the agent's own provider. When that
provider's CLI stopped for idleness, the review and the Proactivity checks do not start it again:
`ProviderRuntime.prepareBackgroundProfile` keeps the saved model list, and the profile client runs in
its own process, which ends with the generation. When the CLI's file changed since the stop, or after
any other stop, the provider starts first (#43357). The review uses
the provider's light model (`lightModel`, Haiku 5.5 for Claude), or the provider's default model
(`defaultProviderModel`) when no light model is listed, when that model is listed and its standard
input price in `usage-pricing.ts` is lower than the price of the agent's model, with that model's
default reasoning effort. Otherwise, also when a price is not known, it uses the agent's own model
and reasoning effort. Benchmark v2 measured the review quality on `claude-haiku-5-5`. For a Gemini
agent, the review and the finish check use `checkModel` instead: Gemini 4 Hydrogen when it is listed and
costs less than that choice. The tests of 2026-12-23 covered only these two calls on Hydrogen
(`scripts/finish-check-bench.ts --provider=antigravity`, 73 cases), so thread titles, routine report
checks, the skill writer, channel summaries and Proactivity keep the choice above. Proactivity also
stops until the user confirms again when its model changes. The normal follow-up check of an agent on a
Gemini Orchestrator model (`gemini-pro-orchestrator*`) uses Gemini 4 Neon instead (`followUpCheckModel`), when Neon is
listed for the account and supports low effort: an Orchestrator has no effort setting and can pass the 120 s
limit of the check. The check of the primary agent and the text of a due reminder keep the choice above. The review
does not reuse the main chat's prompt cache: its prompt and tools are not the chat's, so its input
is billed at the full rate. It reads the agent's profile, its memories, and the conversation since the last review and after
the latest context reset, with the side-question transcript budget. The prompt holds every
essential memory and as many searchable memories as fit 12,000 characters: first those that share
the most words with the reviewed conversation, then the newest. `Intl.Segmenter` finds the words of
Thai, Lao, Khmer, Burmese, Chinese and Japanese text, which has no spaces between them. The prompt
states how many are not shown, so a review stays the same size at any memory limit. Chat and memory text pass through
the secret redaction before the prompt is made. The model answers `add`, `update`, `forget` and
`archive` operations as JSON. `AgentMemories.applyReview` archives first, then commits the others as
one turn through the checks of the memory tools: the memory limit, the essential budget, duplicates
and the user's selections. A review does not change a memory that the user wrote or whose inclusion
the user chose, a memory whose text changed after the review read it, or a memory whose text the
redaction changed. A memory clear during the review drops all of its changes.

An `update` with `inclusion` `essential` promotes a searchable memory. The review ignores `searchable`
on an `update`, because Haiku adds it to ordinary corrections and it would demote essential memories.
A review does not save a text in which less than half of the letters are of a script that is nowhere
in its prompt, such as Arabic letters inside a Thai sentence. The model invented them. Then it also
does not `forget` or `archive` anything, because the lost text can be the one that replaces the old
memory. A text mainly in such a script stays: a user can type Hindi in Latin letters.

### Memory archive

An agent memory is active or archived (`projection_agent_memories.archived_at`, migration 85). The
memory limit counts only active memories, and the agent, the review prompt and the Memories list see
only them. When a new memory would pass the limit, `AgentMemoryStore` first moves the least recently
used memory to the archive: the oldest of `updated_at` and `last_used_at`, only from the memories
that the agent saved itself, that are not essential and whose inclusion the user did not choose. When
no memory can move, the save is refused as before. `search_memories` and site memories set
`last_used_at` at most once a day. When `search_memories` finds fewer active matches than it can
return, it also searches the archive, and restores each archived match. A save with the text of an
archived memory restores that memory. A `remember` call with the ID of an archived memory restores it
first, then stages the correction. A restore by the agent never moves a memory with a staged change to
the archive, and a new memory moves one only when no other memory can. Archive and restore are
`agent-memory.archived` and `agent-memory.restored` events. Archiving keeps the memory's inclusion; a restore makes an essential
memory searchable only when the essential budget is full. The archive has no size limit. Clearing the
memories also deletes the archive, a duplicated agent gets a copy of it, and an instance transfer and
a data export include it. The user archives, restores and deletes archived
memories in Memories; a joined server serves this with `agent-memory-archive-v1`. Chat memory-change
lines do not show archive changes, because released clients refuse an unknown action.

Only one review runs at a time, and only when a profile-client slot stays free for the user. A
review that cannot start waits, and starts when the running review ends or at the next turn. A
clear's review that waits for longer reads the new chat, not the chat that the clear ended. A failed generation or an answer that is not JSON is logged
and shows nothing. A usage limit is skipped silently and does not mark the model. The changes show as a
memory-changes line with its own `memory-review-` turn id, in the conversation that was reviewed.
While a turn of that conversation runs, the line waits for the turn to end. Agent deletion and service stop end a running review.

### Skill suggestions

The same review can ask the user to save a skill. Main passes `reviewSkills` to the agent service:
the local read of the agent's skills (`listInstalledForChatTags`), with no Marketplace request.
Without it, or when it fails, the review suggests nothing. The prompt adds the agent's skills, with
`canUpdate` true only for a skill of the local library (`local-skill-<uuid>`), the texts of the
last 20 skill questions of the agent, the last 5 saved skill changes in the chat, and the tool steps
of the reviewed turns from their traces, failed steps and the step after each first, at most 80. The
questions come from the agent's own chat and all its side threads (`readLatestSkillSuggestions`), because Skip stays on the
device and the review must not ask a skipped question again. A branched thread copies its messages, so
the copies of a question count as one. `openbot.db` is their only copy, so a
deleted thread or history takes its questions with it. Step text passes through the secret
redaction too. The skill rules follow the background skill review of Hermes Agent (MIT): a signal
must fire (a correction of how the agent does a class of task, a technique that is not obvious and
worked, or a listed skill that was wrong), an update of a covering skill comes before a new skill,
a new skill has a class-level name, and environment failures, claims that a tool does not work,
errors that went away, tasks done once and attempts that never worked are not skills. The review
suggests at most one skill, and only when a signal fired. Main also passes `reviewSkillsFull`: true
when the agent's skill lock holds `INPUT_LIMITS.agentSkills` skills, so the install of a new skill
would fail. Then the prompt forbids `create` and the review drops a `create` answer, which an idea
from the OpenClaw skill workshop (MIT) suggested: check a limit when the review proposes, not when
the save fails. Update suggestions stay. When the read fails, the review can still suggest `create`.

Skill learning is a setting of the server that runs the agents: Server settings > Memory >
Skill learning, with Automatic (the default), Ask first, or Off. An owner or admin of a joined server
sets it through `skill-learning-v1` (see [servers.md](servers.md)). Main owns
`openbot-skill-learning-v1.json` (`SkillLearningPreferenceStore`) and passes `skillLearning()` to
the agent service, which reads it at each review. Off sends no skill rules, skills or work steps to
the review. Ask first shows the suggestion as a question, as below. Automatic saves the skill
without a question, as Hermes does.

In the Automatic mode, the review's message is the lesson in one to three sentences, not a question.
After the review commits its memory changes, a second profile-client generation without tools
writes the skill (`agent/skill-learning.ts`, after the Hermes skill review): the procedure first,
pitfalls on their steps, general rules only, in the user's language. It reads the lesson, the
redacted reviewed chat and its work steps, and for an update the current description and
instructions; it keeps every part that the chat does not show is wrong. It answers
`{description, instructions}` as JSON, at most 500 and 12,000 characters. For a current text of more
than 10,000 characters it answers `{edits: [{oldText, newText}]}` instead, as the skill patches of
Hermes and OpenClaw do, and the description stays. The host applies the edits only when the
words of each `oldText` occur exactly once and no two edits overlap; else it saves nothing. Spaces and
line breaks can differ, because small models join wrapped lines. A text of more than
100,000 characters gets no writer. Main's
`localSkillLearner` saves it in the local library: a new skill gets a YAML-safe `SKILL.md`, and an
update keeps the other files and frontmatter keys of the current revision, at that revision. The new
revision is installed for the agent only; when the install fails, the revision is withdrawn. The
chat then shows a "Created skill" or "Revised skill" line with the review's turn id, and a later
review reads it as an earlier skill line, so it does not save the same lesson again. The review
does not change a skill whose text the redaction changes. When that is the case, when no
profile-client slot is free, or when the writer, the save or the install fails, the review shows
the question instead, so the lesson is not lost.

The answer's optional `skill` field is decoded apart from the operations, so a bad suggestion is
dropped and the memory changes still apply. The review also drops an update of a skill that is not
in the local library or that the agent does not have, and a new skill with the name of one the agent
has, and an update of a skill that has a skill line (created, revised or installed) in the reviewed
turns, because the agent already changed it. A line with a `memory-review-` turn id does not
count: after a clear, the line of the clear's review comes after the reset marker, so it is in the
next reviewed turns, and the next lesson for that skill must still revise it. In the Ask first mode, an accepted suggestion is a system message with the item type `skill-suggestion:create` or
`skill-suggestion:update:<skillId>` and the model's question as its text, shown after the
memory-changes line, also when the review changed no memory. Clients that do not know the item type
show it as the agent's message, and it counts as unread. The provider history does not have it, so
`deliveryPromptInput` puts it, with the skill-writing rules, before the user's first message after
it (`agent/skill-suggestion.ts`). When the user agrees, the agent saves the skill with
`create_skill`, or with `read_local_skill` and `revise_skill`, and the usual skill line shows. A later user message gets no note, unless it is a reply to the question
(`replyToMessageId`): then the note belongs to that question, whatever came after it. When a clear of the context comes between
the reviewed chat and the user's answer, as when the clear started the review, the provider no
longer has that chat. Then the note also repeats it: the transcript of the cleared chat, newest
part first within 24,000 characters, and its tool steps.

The message also carries `skillSuggestion: { name }`: the skill name, redacted, and for an update the
name from the agent's skill list, not the model's. The field is in the stored message JSON, so it
needs no migration. The frozen Team API projections drop it; under `skill-learning-v1` the host adds
it back after the projection, and the team client copies it back after the decode (see
[servers.md](servers.md)). The mobile app and older clients show the text. The renderer draws a message with the name as the skill variant of the Marketplace suggestion
card (`SkillSuggestionChatCard`). Save, or Update, calls `agent.saveSkillSuggestion` with the agent
and the message id. `MemoryReview.saveSuggestion` reads the question and the chat that its review
read (`reviewedChat`), and runs the Automatic writer and save above, not a turn of the agent: about
7,500 tokens instead of a full turn with the agent's tools and history. The skill line then comes
with a `memory-review-` turn id; during a turn it waits, as a review's lines do. A second press, as
from another window, returns at once; a press after the skill line saves nothing again. The note
above is not added after a suggestion that a later skill line already saved. When the host saves
nothing (the message is gone, no model, the writer or the save fails, or a joined host does not serve
`skill-learning-v1`), the call returns `saved: false`, and the card sends a short yes as the user's
message, which the note turns into the save. The yes is a reply to the question, so typed messages,
routine runs and other questions in between do not matter. A host without this rule still gives the
agent the question as the referenced message. The yes goes to the chat of the press, also when the
user opened another chat while the host wrote. On a joined server and in the web client, Save sends
`POST /v1/skill-suggestions/save` to the host, which runs the same save. The card is busy from the press, and done
when a skill line for the same skill follows (created for a new skill; revised or installed with the
same id for an update). A new skill with another name counts only after
the first answer to the question, or after a reply to it; a reply to another question does not count. Dismiss and undo use the local dismissals of Marketplace suggestions.

### Skill fixes while the agent works

When skill learning is Automatic, an agent can also fix one of its local skills in the turn, without
a question first. This follows the skill patch of Hermes Agent: the developer instructions
(`skillRevision`) tell the agent to revise a `local-skill-` skill when the user corrects how it
follows that skill, or when a step fails and it finds the fix, and to change only that step. Not for
a one-time preference. Ask first and Off leave the line out, and they also replace the general skill
line ("Keep reusable procedures in skills") with one that tells the agent to save a skill only when
the user asks or agrees to a skill question. So in these modes the agent does not save a skill that
nobody asked for. The `create_skill` and `revise_skill` tools stay, so a request from the user still
works. The line is not in `tools/agent-context/budget.json`, because that fixture has no setting; the
fixture measures the Ask first and Off line, which has the same length as the general line of Automatic.

`revise_skill` publishes the next revision and installs it for the calling agent when that agent has
the skill (`installedRevision` is not null), so the chat shows one "Revised skill" line. Other agents
keep their revision until an explicit install. When the installed copy has changes that are not in
the lock file, the install is refused and the tool error says that the revision was saved and the
copy was kept; the agent installs it with `install_local_skill`, which asks the owner on a card before
it discards the changes, and does not revise again.

There is no Undo control. Revisions are never deleted and a revision reaches only the agent that
made it, so the user asks the agent to undo the change: the guidance tells it to read the revision
before with `read_local_skill` and publish its files with `revise_skill`.

## Idle provider sessions

A loaded provider session holds processes: the CLI, its MCP servers and its background terminals.
OpenBot unloads a session that has no turn, keeps its identity, and resumes it at the next turn.

- Claude closes the `claude` process of an idle thread, and each ACP client closes an idle session
  (`IdleThreadPool` in `src/backend/idle-thread-pool.ts`). The client opens it again from the session.
  No idle release closes a session while a resume or a turn start uses it (`keepOpen`). An ACP
  client that shares one process between sessions waits for a `session/close` that still runs, at
  most 10 seconds, before it opens the same session again. Without this, Grok refuses the message
  with "failed to set session model" (#35915).
  An Antigravity turn that ends while one of its tool calls still runs, such as a daemon command, holds
  the session's process (`AcpThread.workHold`, #9551). No idle release closes it, and the provider
  process stays, until the session does not change for 30 minutes, or for 4 hours at most. A command
  that is not a daemon holds the session while it runs, also with no output, until Antigravity reports
  its end, a Stop, or 4 hours after it started (#23225). Its wake in the agent's own chat waits as long.
  When memory is low, `releaseQuietBackgroundThreads` closes a held session that did not change for
  10 minutes. On a desktop only critical memory pressure does this
  (`src/main/desktop-memory.ts`), not a macOS memory warning, which can last for hours. On Windows and Linux,
  critical is less than 400 MiB of free memory (`MemAvailable` on Linux), and it ends at 1000 MiB, or after
  30 seconds above 400 MiB. On each desktop, the next message of a Claude chat also tells the agent which background work stopped
  (`lostBackgroundWorkNote`).
  When Antigravity loads a session again, it can tell the agent that a server restart stopped its
  subagents and background tasks, also when nothing ran (#15853). So when OpenBot stops a session
  with no turn and no held work, the next prompt to that session starts with a note
  (`SESSION_RELOAD_NOTE`): no server restarted, and the agent's teammates and OpenBot tasks still run.
  Antigravity puts its notice after this note and asks the agent to check the status, so the note also
  says not to ask the teammates for their status because of the notice (#40339), and not to mention the
  note or the notice in the reply (#45838). It says why the notice is wrong, so that an agent does not
  confirm the restart when the user asks about it.
- An ACP client keeps up to 4 idle sessions open for 15 minutes (`ACP_IDLE_SESSION_LIMIT`,
  `ACP_SESSION_IDLE_RELEASE_MS`). An OpenCode chat with Computer Use has its own process, so the
  OpenCode client counts these chats apart and keeps the last 3 open for the same 15 minutes
  (`ACP_IDLE_COMPUTER_USE_PROCESS_LIMIT`, #41841). Claude keeps up to 4 idle threads for 15 minutes
  (55 minutes when the prompt cache TTL is 1 hour). Pi keeps up to 4 idle threads for 30 minutes.
  When the memory of a server is low, `releaseExtraIdleThreads` closes all but the newest idle session.
- One Codex app server holds every thread of its account, and stops the MCP servers of a thread only
  when it unloads that thread. `CodexIdleSessions` (`src/backend/agent/codex-idle-sessions.ts`)
  releases an agent session 15 minutes after its last turn ends (`CODEX_SESSION_IDLE_RELEASE_MS`).
  When a turn ends, it keeps up to 4 newest idle sessions of the same app server and releases the
  older ones at once (`CODEX_IDLE_SESSION_LIMIT`). `ThreadLifecycle.releaseIdleSession`
  keeps a session whose agent has a running, starting or compacting turn, a pending approval,
  question or browser takeover, or whose thread has a background terminal (`thread/backgroundTerminals/list`). It drops
  the routing before it sends `thread/unsubscribe`, so the next turn sends `thread/resume` after the
  unsubscribe. Codex unloads a thread with no subscriber after `thread_unload_delay_secs` (60 s by
  default) with no activity. That unload ends the thread's unified exec processes and its MCP servers.
  When an MCP server is switched off, edited or removed while a turn runs or starts, the session keeps its old copy
  (`ThreadLifecycle.holdsRetiredApp`). `CodexIdleSessions` then releases that session 15 s after the turn ends, and
  not after 15 minutes. A background terminal or a working subagent still holds it, and OpenBot checks again every
  15 s, so the old copy stops soon after that work ends and not before it (#42916).
  An agent delete sends `thread/archive` after the unsubscribe: Codex ends the thread before it answers,
  so Windows can remove the workspace (#6266).
- When an agent thread is archived (Archive, `close_task` or an automatic archive), OpenBot also archives its
  Codex session (`ThreadLifecycle.archiveCodexSession`), so the session leaves the Codex list and its writer lock
  ends (#37080). Work in the agent's other threads does not delay it. A Codex archive ends the subagents and
  the background terminals of the thread. So a session with one of them stays open (`archiveEndsWork`), and the
  idle release archives it after they end. A skill or MCP server change makes the session inactive, and only the next
  session of the thread archives it. So for a thread with no active Codex session, the archive takes its last Codex
  session, but not when another Codex app continued it (#45098). If that session still has a subagent or a
  background terminal, the next Codex session start or resume archives it. `provider-archive-retries.json` keeps each
  archive until Codex does it: when Codex is not running or stops first, or another Codex app holds the session,
  the next Codex session start or resume tries again. It drops the archive if the session has a turn that started
  later. A restore also drops it, and the next turn sends `thread/unarchive`. When Codex answers
  `no archived rollout found`, OpenBot tries the resume once more, because another Codex app can have restored
  the session. If Codex still says that the session is archived, it is a missing session: the thread gets a new
  one with the usual handoff (#43071).
- Claude keeps a background command after an interrupt, and starts a turn by itself when the command ends. So
  Archive and `close_task` also stop the background work of that thread (`AgentService.closeTask`,
  `TurnLifecycle.stopThreadBackgroundWork`), and interrupt a turn that still starts by itself in the closed
  thread (#38304). A thread that is opened again runs as usual. An automatic archive does not stop background
  work. Only the Claude client has a stop for background work: with another provider the background
  work goes on, but a turn that starts by itself in the closed thread is interrupted. Codex keeps its background terminals, as above.
- An automatic move in the account pool waits while the agent's Claude session runs background work
  (`AgentService.#modelMoveWaits`, #12205). A provider or account change that the user makes waits in the same way, but
  only for the main chat and the open tasks, where the app shows the work (#23287). Messages run on the current model
  meanwhile. A move at a usage limit does not wait. When the user leaves the agent's account out of the pool, the
  pool move (#42179) and a waiting change of the user do not wait.
- Each move to another provider or account ends all old sessions of the agent, after a running turn. The request
  behind stopped background work goes back in the queue with a list of what stopped, so the agent continues with no
  new message. The messages of a person that the agent already answered stay in the chat: all of one chat or thread
  continue together in one turn, before new messages (`answered` in `MailboxStore`, #46771). Until that turn starts, the
  queue lists them as queued with no position, so a usage limit still shows its card, but their chat rows stay
  completed, and the queue panel leaves out a queued message with no position. A stop or a new chat ends that wait. At a usage limit with no move,
  the request waits in the queue as before. A teammate's request with a final answer does not run again; an automatic
  interim reply is not a final answer. In that case, in a channel and in a routine thread, the next turn gets the list
  (`TurnLifecycle.moveBackgroundWork`). After an account is left out, an agent that chose the account itself stays, and
  so does each agent while no account of the pool is ready.
- Codex keeps the commands of a turn after `turn/interrupt`. So the Stop of a chat turn (`AgentService.interrupt`:
  the Stop button, and a stop from a routine, channel or chat app) and "Stop all agents" also end the commands
  that the stopped turn started, and those of the subagent turns that this Stop interrupted
  (`CodexAppServerClient.stopTurnCommands`). When only subagents still work after the turn, the Stop ends the
  commands of each subagent turn that it interrupts. A subagent turn that an earlier stop interrupted keeps its
  commands. When a command returns control to Codex, only the command wait logic can stop it.
  This keeps independent background commands running, even in the same turn.
  For the other commands, OpenBot matches the thread's background terminals to the turn's
  `commandExecution` items by item ID or process ID, sends `thread/backgroundTerminals/terminate` for each, and
  lists them again. A command that the turn starts after the Stop ends too. Commands of earlier turns, such as
  a server, keep running. The step runs in the background for up to 5 s and only logs a failure. A stop by another
  agent (`interrupt_agent`) ends the commands of the turn that it stopped, on that turn's own thread, and only after
  the stop is allowed (#33406). A task Stop and the welcome skip do not use it; closing a task is a separate path
  (#25650) (#32760).
- Codex refuses a Stop when it runs a different turn from the one that the chat shows ("expected active turn id
  … but found …"). `AgentService.interrupt` then sends `turn/interrupt` once more with the turn that Codex named, and ends
  the shown turn too (`AgentService.stopReplacedTurn`), so waiting messages start. It does not stop the named turn
  when OpenBot already runs it, or when the shown turn has ended: that work began later. `interrupt_agent` does
  not do this (#39738).
- The Codex app server keeps the tool list of each MCP server in memory for 30 minutes. With a valid
  list, a resumed thread does not wait for its MCP servers to start; without one, the first turn waits
  up to `mcp_optional_startup_grace_ms` (10 s) for each slow server. So `ProviderRuntime` stops an
  idle Codex app server 30 minutes after its last use, not after the 10 minutes of the other
  provider CLIs (#16388). A Workspace only Codex process still stops after 10 minutes.
  `clientFor` and `clientForAgent` count as a use. A read of state, such as the runtime snapshot, must use
  `runningAgentClient` or `lastCompactionMode`, so a client that connects does not keep an idle CLI
  running (#37210).
- Codex shortens the input schema of an MCP tool that is larger than 5,000 bytes, and its nested fields
  become `unknown` for the model. OpenBot raises this limit to 65,536 bytes
  (`tool_input_schema_max_bytes`) when Codex uses OpenAI models, because they load the tools only when
  they need them. A custom endpoint and Computer Use keep the Codex default: they can get each tool in
  each request. Codex before 0.158.0 ignores the setting (#36206).
- Codex leaves out an MCP tool when it cannot read the input schema of the tool, for example `items` as a list
  or `required: true` in a field. It writes this only to its own log, and `mcpServerStatus/list` still lists the
  tool (#44431). It also leaves out a tool whose `_meta.ui.visibility` has no `model`. `codexLeftOutTools` holds
  the rule, measured with Codex 0.172.0 to 0.181.0-alpha.34. When a server is ready, OpenBot reads the schemas from
  that list and names the refused tools in a notice, one time. `test_mcp_server` names both types, each with its
  reason. OpenBot does not change the schema. When a new Codex reads such a schema,
  `scripts/codex-code-mode-mcp-e2e.ts` fails: change the rule then.
- Codex refuses a full MCP server for one answer that it cannot read, such as a tool icon with a text in
  `sizes`, an empty `nextCursor` or an old protocol version. The connection test of OpenBot and other
  providers can accept the same answer. For Full access agents, the MCP relay already corrects two such
  answers: an `outputSchema` that is not an object, and a usual result for `server/discover`. After Codex
  refused a server, the alert, the connection test and `test_mcp_server` say so
  (`McpGateway.recordFailedStart`). `codexToolsPageRefusal` only finds the name of the tool: it never
  decides that Codex refuses a server. Codex gives the same text for some
  temporary first answers and for a refused one, such as "discover and legacy initialize both failed". These keep
  the general text (#44463).
- Codex keeps the closed connection of an MCP server that stopped, and sends no event: each later call
  fails with "Transport closed". `CodexAppServerClient` then sends `config/mcpServer/reload` at once.
  Codex connects only the closed servers again, so the session, the healthy servers, their calls in
  progress and the background commands stay. OpenBot does not repeat the failed call, because it can
  have run. When no call to the server works after a reload, OpenBot waits 1 minute, then longer,
  before it tries again. A passed server test does not wait. An error that a running server relays
  with the same words does not count (#29907). The same applies to the Computer Use process of a chat
  (#46562).
- For an MCP tool that the model calls directly, Codex gives the model only `structuredContent` when
  the result has it, and drops the text and the pictures of `content`. The Computer Use driver sends
  each screenshot beside `structuredContent`, so the model got no picture (#19889). OpenBot sends
  `features.mcp_direct_call_mixed_output` when it starts or resumes a thread on Codex 0.180.0 or later:
  the model then gets the JSON first, and then the text and the pictures. Codex leaves out text that
  repeats the same JSON. The tap cannot remove `structuredContent`: the driver's own MCP process
  refuses a result without it for a tool that has an output schema. An older Codex still gives no
  picture. Codex marks the setting as under development, so run
  `bun scripts/codex-code-mode-mcp-e2e.ts` with each new Codex pin: it fails when the model gets no
  picture. When Codex turns the setting on by default, it can go.
- Each provider that is on starts at launch, to read its sign-in state and models. `ProviderRuntime`
  stops a provider that no agent uses 60 s after its start, and does not wait for the next idle check.
  Its state and models stay in the app. While no agent has a provider, such as in the first setup, the
  slower idle check applies.
- A message to a provider CLI that stopped for idleness is stored at once
  (`ProviderRuntime.wakesAfterIdleStop`), and the drain starts the CLI again, so the chat shows the
  agent working during the start. While another provider is ready, the same applies to a start that
  already runs, such as at launch, and to a CLI that exited and comes back
  (`ProviderRuntime.startsAfterStore`, #42174). Before, the phone got no answer during such a start and
  held the next messages of the chat. After a failed start, or after any other stop, a send waits for
  the start and returns its error (#26012). `scripts/opencode-idle-wake-send-e2e.ts` checks these cases.
- When the memory of a server is critical, `MemoryHold` releases every idle session of each kind at once.
- A routine session is ephemeral and is not released.
- Outside Windows, the Claude, Codex and Pi CLIs start as the leaders of their own process groups
  (`src/backend/provider-process-group.ts`). When the CLI exits, OpenBot sends SIGTERM to what is
  left of the group, then SIGKILL after 2 seconds. A child of an MCP server outlived the Claude CLI
  without this. Shell commands run in groups of their own, so a server that the agent started keeps
  running. Windows stops the tree with `taskkill /T`.

`bun run test:codex-idle-thread-release` checks the Codex release with a fake app server.
`scripts/provider-session-reuse-e2e.ts` checks that the group ends with the Claude and Codex CLIs.
ACP agents get no group: some leave their shell commands in the agent's group, and the group stop
would end a server that the user started from the agent.

After a command probe or the Pi process exits, OpenBot waits up to 250 ms for the last output.
It then closes its readers if a child still holds the pipes open. This does not signal the child.
The process launcher closes the readers in the process that owns them. An earlier command deadline
still applies. If a command expires or is cancelled before the launcher is ready, OpenBot removes
it from the queue. The direct fallback cannot start it later. `bun run test:process-launcher` checks
both launch paths and the last Pi response when another process holds the pipes open.

While the process launcher has programs, OpenBot asks it for an answer every 10 s. After six checks
with no answer, OpenBot stops these programs and that launcher, and the next program starts in a new
one. Each message from the launcher counts as an answer. A late check starts the count again, so
sleep or a stall of the main process does not look like a silent launcher.

### Work that a restart stops

A stop of OpenBot ends the background work of each provider. `RestartStops`
(`src/backend/agent/restart-stops.ts`) keeps what stopped, so the agent hears about it after the start (#29295):

- **At the quit:** `AgentService.saveUnfinishedWork` runs first in `prepareForShutdown`, before a provider
  process ends. It writes `openbot-restart-stops-v1.json` in the user data folder: one note for each chat
  with background work. The Claude note names each task. The note of another provider has no names. Codex has
  a note only for the commands that its Linux sandbox keeps.
- **Programs that agents left running:** on a server, `ServerMemory` keeps a list of the marked programs that
  have no OpenBot parent, and reads it again every 5 seconds. A stop signal of systemd ends these programs at
  the same time as OpenBot, so the list must exist before the quit. The file has the name, folder, ports and
  process ID, and not the command line. At the start, a program that still runs is left out. The folder
  gives the agent. A program outside each agent folder has no agent and gives no note.
- **After the start:** the note waits for the next turn of its chat, on the path of `openBotStopNote`. When
  OpenBot was closed for 30 minutes or less (`RESTART_WAKE_LIMIT_MS`), it also starts a turn in the agent's main
  chat. This turn is a reminder delivery with no reference, which an older release cancels. The chat does not
  show its message. Its prompt starts with plain text (`restartWakeText`): the history import gives a prompt that
  starts with an OpenBot tag another turn, and the answer then shows two times. When another message starts first, it takes the note, and the wake ends with no turn.
  A wake that still waits at the next quit, for example for a usage limit, starts again only when OpenBot was
  closed for 30 minutes or less. After a longer stop, it ends with no turn and the note waits for the next message.
- The note stays in the file until the turn that has it ends. A turn that fails, waits for a usage limit or a
  sign-in, moves to a backup model, or stops with OpenBot keeps the note, and the next turn has it again. A new context or a deleted agent removes it. A thread that
  works on a teammate's request gets no note, because its request already goes back as interrupted.
- A crash, a power loss or a forced stop saves nothing.

## Local turn measurements

The host writes one `[provider-turn]` line per finished trace at log level `info`.
Run `bun scripts/provider-turn-report.ts <path-to-providers.log>` to group the lines by provider,
host operating system and end status. To include the previous log, add its path as a second argument.
Use the `logs/providers` folder in the host's OpenBot data directory. Each optional total includes
the number of turns that supplied a value. A zero count means the value is unknown.

- Times are in milliseconds. When the delivery time is available, `elapsedMs` includes the wait
  from submission until the turn starts. `turnMs` starts at `turn/started`. Tool time includes commands.
  Overlapping intervals count once in each total. Only steps with both events supply time.
  Compare `timedCommands` with `commands` and check `turnsWithLimitedSteps` for incomplete traces.
  Command time includes the work of the command. It cannot isolate shell startup.
- Requests count distinct Codex usage records with new tokens, Claude assistant message IDs, or
  completed Pi assistant messages. Claude counts each ID once per turn, including background turns
  and subagent requests. It excludes synthetic messages. Other providers can omit this count.
  Internal retries can be invisible. The end status shows whether the turn finished. Check answer
  quality separately.
- Input counts separate cached reads, uncached input and cache creation. Cost totals separate
  provider cost reports, provider list prices, local estimates and mixed sources. A provider cost
  report alone cannot verify a subscription charge.

## Compaction ownership

Codex and Muse complete explicit compaction through turn events. Pi completes it through the request
response. Pi knows no context size directly after a compaction, and OpenBot reads the size at the end of a
turn. `PiAgentClient` thus also reads it one time after the first successful model call that follows a
compaction or a session load, so `ContextCompaction` does not count the work of a long turn as the result
of the compaction. `scripts/pi-compaction-no-op-e2e.ts` covers long turns after a compaction.

Claude manages compaction natively. When Claude Code stops a turn with "Autocompact is
thrashing", OpenBot shows its own text, drops that Claude session, and the next message starts a new
session with the history handoff. OpenCode also uses turn
events: `thread/compact/start` sends a bare `/compact` prompt as a turn in the session itself, and the `opencode/compaction` marker
ends it. OpenCode 1 (checked on 1.19.6) sends no marker. It sends the summary as answer text, then the
token count of the summary request, and it ends the turn with `end_turn` also when the summary failed.
Without a marker, the compaction is complete when there is summary text and that count is not 0; a
failed summary reports 0. If the count before the compaction was also 0 or unknown, the text alone
decides. OpenBot does not use that count as the context size, because it is the size before the
compaction. A count above 0 that is less than 60% of the last one also completes the compaction. All
other compaction turns with no completed marker fail. OpenCode 2.4.5 prepares its own
summary in the background (`compaction.background`, on by default), and `/compact` takes that summary.
OpenCode sends `usage_update` only at the end of a turn, so the first token count after a compaction
already includes the next turn's work. Its flavor sets `usageOnlyAtTurnEnd`, and `ContextCompaction`
does not count such a compaction as ineffective. The minimum-growth guard and the failed-compaction
stop still apply. `scripts/opencode-compaction-e2e.ts` covers long turns after a compaction.
Other ACP and custom ACP agents expose no explicit compaction operation to the OpenBot scheduler.
Unsupported or native-managed clients cannot reserve its queue for a no-op request. Request
completion clears the hold and keeps the minimum-growth guard.

OpenCode 1 (checked on 1.17.5 and 1.19.6) sends no context reading for a model with an unknown context
window, but its reply has the token count of the last model call (#38910). `estimatedContext` in the
OpenCode flavor then makes a reading with `estimated: true`: the input and cache tokens, of the saved
window or else 200,000, the default of OpenCode 2. A real reading for the same model always wins, and
a compaction, a failed turn and a stopped turn make no estimate. The estimate is not
in `reportedWindow`, so an error text does not use it. With no saved window the reading also has
`windowAssumed`: it is for display only, has no `autoCompactAt` and starts no compaction, because the
model can have a larger window. A count above 200,000 proves that it has, so that reading has no size
(`totalTokens: null`), and the ring shows an unknown size. The clients still offer **Compact now**. A
joined client gets the estimate only with `context-estimate-v1`
([servers](servers.md#context-usage)). OpenCode 2 is left out,
because its reply has the sum of all model calls of the turn.

Antigravity reports its context fill but has no compact operation, so its flavor sets the `handoff`
mode. `ThreadLifecycle.rotateProviderSession` saves the work steps, closes the session, and starts a
new session on the same public thread. Its first turn takes the history handoff, as after a provider
switch. The agent, thread, workspace and messages stay. Only the agent's own chat rotates: an
execution thread has no handoff. The harness also compacts by itself; that only lowers the reported
fill.

A person's message that is only `/compact`, in the main chat of such an agent, starts the same
compaction as **Compact now** (#42441). The harness runs `/compact` only at the start of a prompt, and
the sender line comes before it. `DrainScheduler.compactsTypedCommand` finds the message. It waits in
the queue while a turn runs, and it ends with no turn, so the model does not get it. The handoff leaves
it out. As with **Compact now**, it does not wait for a command that runs in the background, and with no
open session the chat shows that it cannot compact. In a thread, or with text after the command, the
message goes to the agent as text.
`scripts/antigravity-background-command-e2e.ts` checks this.

The close of the session also ends a command that runs in the background, so an automatic compaction
waits for it (#40718). `ContextCompaction.reserveAtLimit` asks `AgentClient.wakesAfterBackgroundWork`
at the end of a turn and before a queued message. While the chat shows "Waiting for background work…",
messages run in the same session, and the chat compacts at the end of the turn that reports the
command. **Compact now** does not wait. `backgroundWorkThreads` is not the signal here: it can stay set
for 30 minutes after the command ends.
`scripts/antigravity-background-command-e2e.ts` checks this order.

Codex retains the 80% threshold based on its last reported token usage and context-window size.
Cumulative account usage is not context occupancy. A missing report is not zero usage. No fixed
200,000-token context window or per-turn model summary is added. Codex 0.174.0 and later also
prepares its summary in the background (`features.async_compaction`), which only the OpenAI and Azure
providers support. OpenBot turns this on only when the user's Codex config does not switch it on or off,
and it keeps the user's `model_async_compact_threshold_percent`. When Codex cannot read its config, OpenBot
sends the feature as `true`, which replaces the user's value, so an invalid percentage does not stop the chat.

### Saved context size

`thread_context_usage` (migration 91) keeps the last reported context size of each thread, because
most providers report it only when a turn runs. `ContextCompaction` saves the size with each change
and reads all sizes at start, so the context ring shows the last size after a restart or an update.
A row counts only for the active provider session that reported it. After New chat, a session rotate
or a provider switch, the old size does not show. A compaction that ends with no lower size deletes
the row until the next report, so a restart does not show the size from before it. The saved size is
for display only: it does not start a compaction.

### Background compaction

The server switch "Background compaction" (`background-compaction-v1`, off by default, admin only)
is the only OpenBot path that adds an automatic model call. `BackgroundCompaction`
(`src/backend/agent/background-compaction.ts`) starts one preparation per thread when the usage
reaches 0.65 of the compaction point, through the optional `AgentClient.prepareCompaction`. A real
compaction, a provider, model or effort change, a session rotate, the thread's end, or the switch
going off drops it through `discardPreparedCompaction`. The state is in memory only: a restart loses
it, and the thread then compacts as before.

A failed preparation, or a ready Claude copy that was discarded, is tried again after the next turn
ends, with at most 2 failures until the thread compacts (#41928). A new model or effort, or the switch
going off, starts the count again. A preparation that a provider stop interrupts is not a failure. A
provider answers `later` while it cannot prepare yet, for example while Claude still has background
work. That does not count as a failure. `unsupported` is not tried again. The log has one line for each
failure, and one line for each reason why OpenBot did not prepare a copy or did not use a ready Claude
copy. A chat with background work at the end of each turn, or one long turn that passes the limit,
still compacts in the turn.

- Pi copies the session file and runs `compact` in a second Pi on a `--fork` of the copy. It gives the
  summary to the live Pi's extension (`/openbot-prepared-compaction`). Pi's next compaction takes it in
  `session_before_compact` with no model call, if the branch, model and size still fit.
- Claude forks the transcript at the last safe point with the SDK `forkSession`, and runs `/compact`
  on the copy in a second query. `applyPreparedCompaction` runs before the next turn, or for a
  cache-expiry compaction, when the next turn would pass Claude's threshold. It refuses while the
  session is busy or when the copy no longer fits. It closes the source, adds the source entries
  after the cut to the copy with `forkedFrom`, and `ThreadLifecycle.adoptCompactedSession` binds the
  copy as the active provider session. The source transcript stays unchanged. The history reader maps
  `forkedFrom` entries back to their source ids, so items are not repeated.
  A session file can be larger than the heap limit of the main process, mostly because of screenshots and
  other tool output (#33137). `readClaudeTranscript` reads one line at a time and leaves the tool output
  out of memory. `writeClaudeCopy` writes one line at a time, and reads the left out values of that line
  from the source again. A left out value that is not read again stops the preparation, so it cannot get
  into the copy. Other content, such as pasted pictures and the input of tools, stays in memory one
  time while OpenBot prepares the copy. OpenBot reads the entries after the cut in full.
  Claude Code writes parallel tool calls and results as side branches. `tailWithParallelCalls` puts them
  after the last entry of their message: first the calls, then the results, each in file order. OpenBot
  keeps the source session when another side branch, such as a rewound one, follows the cut.

Claude Code keeps the skills that an agent opened in the memory of its process, and adds their text
again after a compaction. A new process, after an idle release or for the background copy, does not
know the skills that an earlier process opened. A `SessionStart` hook (`src/backend/claude-lost-skills.ts`)
reads their names from the transcript after a compaction and tells the agent to open them again. It
leaves out the skills that Claude Code restores itself.

The design uses Hermes's on-demand discovery, stable instruction ordering, and bounded local
history recall as references. OpenBot retains each native provider's session and compaction rules.

## Model catalog

`ModelCatalog.refresh` (`src/backend/agent/model-catalog.ts`) reads `model/list` from each running
CLI the same way. It has no provider branch. A provider whose list differs sets `catalog` on its
driver in `src/backend/provider-drivers.ts`: Codex pages its list and reports a Fast tier, Claude
Code names its models itself, OpenCode drops models that the stored key cannot use and keeps its
free tier when discovery fails, and a custom agent gets the full request timeout. A new provider
adds its rule there, not in the catalog.

A refresh shows the models of each provider when its own read ends, and does not wait for the slowest
provider (#40571). A failed read keeps the models that are listed at that time. When several providers
start together, such as at launch, a provider that is ready before the others and has listed no models
since OpenBot started gets one early read (`listModelsWhileOthersStart`). This read only shows the models. The refresh after all starts still
decides if an agent must leave a model, because the first list of a provider can be partial.

Claude sets `relistWhileRunning`, so a Claude Code that the user updates shows its new models within
about 10 minutes, without a restart (#37968). Claude lists short names such as `sonnet`, and each
version gives them its newest model. A session that started before the update still runs the old
version, so `ClaudeAgentClient` keeps the names of the list that was current at the session's start
(`modelSdkValues`) and sends the full ID of a model that this list does not have.

The Claude driver also sets `accountListsFollowCli`, for the lists of added accounts (#43540). OpenBot
does not check an added account again within 5 minutes, but a Claude start on another Claude Code
version checks it at once. When that check fails or gets no list, the next start checks the account again.
The 10-minute read also reads an added account that has a running agent on the current version.
This read replaces the list of the account, keeps the last list when the answer fails or is empty, and
moves no agent. An added account with no running agent gets a new list at its next check.

The Claude driver also sets `listFollowsProgram` (#43895). When an agent calls `list_models`, `create_agent`,
`update_profile` or `update_agents`, `recheckMissingForAgent` compares the Claude program file (inode, size and
time) with the file of the last read. When it changed, OpenBot reads the lists of Claude and of the added accounts
with a running agent before it answers. No Claude session restarts and no agent moves. A Claude that stopped
because it was idle is read with a short-lived process. The added accounts are also read while OpenBot's own Claude sign-in is missing. Calls at the same time share one read, and an agent waits
at most 20 seconds. After a failed read the last list stays, and OpenBot tries the same file again after 30
seconds. A launcher script that an update does not change is not found this way; the 10-minute read then shows the
new models.

The Claude driver also sets `readsSignInWhileStopped` (#33976). The same agent calls read the sign-in of a Claude that
is stopped or signed out, and start no Claude session for the read. When the result differs from the shown state,
OpenBot uses the normal start, which asks for a sign-in or connects Claude again. With an added account or a saved
key, only the own sign-in changes to signed out, and Claude stays stopped. Calls at the same time share one read.
After a failed read the last state stays, and OpenBot does not read again for 30 seconds. A Claude that still runs is
not read this way.

## Provider CLI updates

The runtime manager offers the latest upstream release of each provider CLI. It checks at startup,
every hour, and when the user selects `Check for updates` (`provider-runtime-releases.ts`). It uses GitHub
`releases/latest` for Codex, Pi, GitHub Copilot, Mistral and Gemini (`google-antigravity/antigravity-cli`), the npm `latest` tag for Claude, OpenCode, Kimi and Cline, `x.ai/cli/stable`
for Grok, the `muse-stable` channel for Muse, Cognition's `cli/current` manifest for Devin, and the ACP registry entry `cursor` for Cursor. The version in `native-runtime.lock.json` is what a first install uses before a check has
answered, and Bun, which is a tool runtime and not a provider, stays on it. When the last check
found no release for a provider that is not installed, `Download` and `Retry` look it up again,
with the blocklist, for up to 10 seconds, before they use the pinned version. A vendor can remove an old build, as
Cognition did for Devin CLI 3000.11.234 (#13549), so the pin alone can be a dead link.

Gemini (`antigravity`) does not update automatically from upstream GitHub releases, and OpenBot
does not show unsolicited update toasts for it. A newer upstream release stays available for manual
update in Settings > Providers. On each update check, OpenBot also reads `native-runtime.lock.json`
from `openbot-hub/openbot` `main`; when the pinned `antigravity` version in the lock advances (on
`main` or in the bundled lock), OpenBot automatically updates managed Gemini installs to that
pinned version, and first-time Gemini downloads install that pinned version.

Every upstream download is checked against its source's own hash: the GitHub asset `digest` for
Codex, Pi, Kimi, GitHub Copilot, Mistral and Gemini, the manifest `checksum` for Muse, the manifest `sha256` for Devin, and npm `dist.integrity` for Claude, OpenCode and Cline. x.ai and the ACP registry publish no hash,
so a Grok or Cursor release is trusted on TLS alone. A Cursor release must use
the pinned `downloads.cursor.com/lab` path for its target, with a build that starts with the
registry date, and keep the pinned command. An upstream install writes `openbot-install.json` with the SHA-256 of each
file it installed, and every start verifies that record and the binary's `--version` before the
install is used. The newest version in the store that verifies is the one that runs.

`provider-runtime-blocklist.json` on `main` names versions no installation may offer. It stops a
broken upstream release without an OpenBot release. When the OpenBot copy of a provider runs a blocked
version, the automatic update installs the version that the check offers, also when it is older, and then
removes the blocked copy. Each update check also removes a blocked copy that is not active. A copy that
another OpenBot process stamped in the retention time stays. A CLI that the user installed or configured stays. A list
that cannot be read blocks nothing.

A release can also be broken on one kind of computer only, as GitHub Copilot 1.0.128 is on Intel Macs (#41614).
When the program of a downloaded version crashes in the install check (`crashedAtStart` in
`provider-runtime-manager.ts`), OpenBot saves that version in `.not-started-versions-<target>.json` in the
runtime folder and does not offer or install it again, also after a restart. An update keeps the working
copy, and a first install continues with the pinned version. A later version is offered as usual. Retry,
right after a failed update, removes the record and tries that version again. A timeout, a refused start, a
download or disk error, and a processor or kernel that the program does not support are not saved, and the
pinned version is never skipped. A record that cannot be read is ignored.

The `Provider CLI canary` workflow (`.github/workflows/provider-cli-canary.yml`) finds a broken
release before many users install it. Every six hours it reads the newest release of each provider
for each target, installs the newest OpenCode through `ProviderRuntimeManager`, and runs the
conformance cases on it with a fake model server on this computer and no account
(`bun run test:provider-cli-canary`). The run fails when the install is not the version that an
update installs now, so a failed release read cannot make it test the pinned CLI. A good run takes
about 15 seconds, so the workflow stops the step after five minutes. The script prints each phase, and
the last line in the log shows where a stopped run was. A stopped run counts as a failed run. The
second failed run in a row opens one issue, and a run that passes closes it. An issue that a person closes stays closed until the canary
passes and then fails two times again. The other
providers need an account, so the canary only reads their releases; `test:provider-conformance` runs
the same cases on each ACP driver over a fake agent.

The provider runtime holds new turns while it installs and activates that managed executable. It
keeps the previous client until the candidate is ready; activation failure removes the rejected
artifact and preserves the old runtime, so a release that does not start leaves the last working CLI
in use. Download status stays `finishing` until activation succeeds.

CLI resolution prefers an explicit `OPENBOT_*_PATH`, then the installed managed copy, then an
automatically discovered system CLI. When the managed copy wins, `resolveInstalledFirst` in
`src/backend/cli.ts` also resolves with no managed copy, at the same time, and a system CLI of the same or a newer
version runs instead: the user's CLI on `PATH` replaces a copy that is not newer. A version that
cannot be compared, such as two Cursor builds of one date, keeps the managed copy. Antigravity has
no `PATH` discovery, so it always runs the managed copy. Updates never run the system CLI's updater. An explicit path
suppresses managed update offers. Startup uses the same selection and reads the executable's version.
On macOS and Linux, discovery looks in the folders of the login-shell `PATH` (`loginSearchPath` in
`src/backend/cli.ts`, shared with ACP and custom agents and cached for 60 s), then in fixed user
folders: `~/.local/bin`, `~/.npm-global/bin`, `~/.volta/bin`, `~/.bun/bin`, the pnpm home, Homebrew
and the system folders. nvm folders are not searched, because only nvm's shell setup selects a
version. The login shell is `$SHELL` when it is a known POSIX shell or fish; otherwise macOS uses
`/bin/zsh`. A shell that does not answer in 5 s does not replace the `PATH` of the last shell that
answered. A periodic refresh of a dashboard card or a custom widget keeps this `PATH` for up to 1 hour, while
the shell profile files stay the same; the next start of a provider or an agent then waits for a new
read. When no shell answered yet, a provider whose CLI was not found keeps its "not downloaded"
row, and `ProviderRuntime` reads the shell again every 30 s, up to 10 times, and again after a wake
(`recoverLoginPath`). Each of these reads can take 2 minutes. A read that is too slow gets SIGTERM 10 s
before SIGKILL, because a hard stop can leave a lock file of a version manager. When one of these
reads answers, only those providers start again. A refresh by the user and a new start of one
provider for a waiting routine also read the shell again. The version probe and each process that OpenBot starts for the CLI (app server, ACP,
Claude sessions, sign-in and sign-out) start with the resolved `launchPath`: the login-shell
folders, then OpenBot's own, then the CLI's folder for a system copy. An app that Finder starts can
then run a `#!/usr/bin/env node` CLI. A CLI that exists but does not start reports whether the
managed copy or the user's copy failed. For OpenCode, when the managed copy is not on disk and the
user's copy does not start, the state is `not-installed` and the text offers the download (#44315).
It stays "could not start" when `OPENBOT_OPENCODE_PATH` is set, when there is no download for the
computer, and when Windows blocked the managed copy.

A native system Codex with no `codex-code-mode-host` beside it, or in `codex-resources`, is
`incomplete`: GPT-6 and other code-mode models cannot run tools with it. A launcher is followed to
the program it starts, at most 4 steps, and the program found after them is checked too, by reading files only: the npm `@openai/codex/bin/codex.js`
(also through its Windows `.cmd` and `.ps1` shims and Bun's global `.bunx` shim) to the platform
package's `vendor/<target>/bin/codex`, a Scoop `.shim` to its `path`, and a shell script with one
`exec` of an absolute Codex path to that path. The check applies to the program found. A launcher
that cannot be followed this way, such as volta, mise or aqua, counts as complete. It runs only when no
complete Codex starts, and Settings > Providers offers the managed copy. A desktop window waits for
the user to click Download. A server (hosted, server mode, or a local server child) runs agents in
the background, often for routines that nobody watches, so `createSystemCliTracker` in `src/main/system-cli-tracker.ts`
downloads the managed copy once per process when an agent uses ChatGPT, the provider is on, the
managed copy is not downloaded, and the user did not choose "Use installed version". It checks
again at each provider status and each change to the agent list, so a server's first ChatGPT agent
starts the download without a restart. An explicit
`OPENBOT_CODEX_PATH` is never `incomplete`. An installed Codex can lose this file while it is stopped for
idleness. The start after an idle stop reuses the CLI that OpenBot found before, so it checks for the
file again, and a missing file starts the full search (#36610). The download replaces the CLI as Download in Settings
does.

Codex itself checks for this file when a session starts, and sends a `warning` when it is missing. For an installed
Codex on this computer, `noteCodexToolHostMissing` then marks the CLI as incomplete, also when a launcher starts it, and
the chat says how to repair it (#46965). When the managed copy is on disk and the user did not choose "Use installed
version", Codex restarts with that copy when it is idle. The mark holds the real path and version of the CLI, so a new version
is checked again. Each incomplete Codex on the computer gets its own mark, at most 20. "Use installed version" clears it, and so does Restart in Settings when no managed copy is
on disk, so a repaired Codex of the same version can run again.
`openbot-provider-use-v1.json` keeps the mark, and a start uses it only while the managed copy is on disk. The same warning with "Falling back to direct tools" does nothing, because commands still work then.

The start-up check verifies each installed copy, and a copy that fails is downloaded again. When an
older copy passes, OpenBot uses it until the update check, which then downloads the failed version
again or a newer release, never an older one. This also applies to Gemini, whose CLI replaces its own file when it
runs outside OpenBot without `AGY_CLI_DISABLE_AUTO_UPDATE=true`. An intact copy that only failed to start, a blocked
version, a download that the user cancelled and a CLI that the user chose instead do not start this repair. When
another OpenBot process repaired the copy, OpenBot uses it with no download. When no such release is known, or
the provider is off, the next update check looks again. `bun run test:provider-runtime-antigravity` checks these cases, but not the cancelled download. A file
can also go away while OpenBot runs: a cleanup of AppData or an antivirus program can remove
`codex-code-mode-host` and leave the `codex` program, which Windows keeps while it runs. Codex then
fails each command, and the resolver does not check OpenBot's own copy for this file. When an
agent starts a turn (`turn-started`), and at each provider status event,
`repairDamagedCopies` checks the program file and the files that a descriptor lists in
`requiredFiles` (Codex: the code-mode host and `rg`), for a ready copy that is in use and has no
`OPENBOT_*_PATH`. When one is missing, it downloads the same release again, or the newer release
that the release check knows. It runs the release lookup first when the known release is older,
and it never installs an older release: without a release that is not older, it only logs. The
commit puts back only the missing files in the existing folder, each one through a temporary name
and a rename, so it does not rename a folder whose program runs, and the provider update path
restarts Codex when it is idle. The turn that starts the repair can still fail its commands. Each
copy gets one repair attempt per run, so a file that an antivirus program removes again does not
start a download loop. When the program itself is gone after that attempt, its phase becomes
`not-downloaded` with no version, so Settings offers Download and no automatic update starts. When only
a helper file is gone, Settings shows the copy as ready. When the download failed, it shows the error
and Retry. The next start checks the copy again. `bun run test:provider-runtime-repair`
(`test:provider-update-busy` also runs it) checks the repair, the folder that stays, the restart and
the limit.

A start reads the hashes only when the file fingerprint in `.<version>.verified.json` changed, so
damage that keeps the fingerprint, or that occurs after the start, passes it. When OpenBot's own copy
fails `--version` or the initialize step (not a timeout), `noteManagedStartFailure` records it, and the next
`repairDamagedCopies` compares the files with their hashes, one time for each failure. When they
differ, it deletes the fingerprint record and downloads the copy again, with the same limits as for a missing file.
A chat that has its own process (Gemini) can crash while the main connection works. `DrainScheduler` then calls
`noteChatStartCrash` at the first crash, which records the failure and sends a status event, so the repair can
end before the message starts again. A longer download lets that message fail, and the next one works. A stop at
low memory and a Windows file block are not recorded.

The repair also applies while an older installed CLI runs in its place. It does not apply when the user chose the
installed CLI, or when the installed CLI is not older. An intact copy that fails to start is not
downloaded. The pinned Codex has no hash for each file, so a failed `--version` shows its damage. When no
release that can replace the copy is known, OpenBot looks for one first and keeps the repair attempt for
the next event. When the repair download fails, Retry in Settings installs the copy again.
`bun run test:provider-runtime-damaged` checks these cases.

Installed runtimes live in one store per computer, `appData/OpenBot/provider-runtimes`, which is the
path the packaged app always used: its `userData` is `appData/OpenBot`. Development profiles differ
per renderer port and per worktree, so a store inside `userData` started empty in each
one, fell back to the user's own CLI, and offered and downloaded the managed copy again. An explicit
`--user-data-dir` still keeps its own store, so automation and packaged smoke checks stay
self-contained. Partial downloads stay in the profile: two instances appending to one `.partial`
would interleave their bytes.

Several instances can therefore write to one store, and they do not all carry this manager: a
released build sweeps every `.installing-` directory it finds when it starts, whatever its age and
whoever is filling it, so this build stages under `.staging-` and keeps the older prefix only to
collect what those builds abandon.

Installing a version is idempotent, so a commit that finds the destination occupied verifies
it and adopts it instead of replacing it, and only a destination that fails verification is moved
aside. That replacement is claimed first, with a lock directory beside the staging ones. The claim
is built away from the path, with the name of its owner already inside it, and moved onto the path
in one step, which the filesystem grants to one instance at a time; the path therefore never exists
without naming an owner. That is what makes age evidence: a claim reads old only when the instance
that made it is gone, never because a live one is part-way through making it. Whoever holds the
claim reads the destination again, so a copy a sibling committed in the meantime is adopted and
never moved, and reads what it moved aside once more before replacing it: neither the claim nor the
reading before the move is a promise about the moment of the move, so a runtime that verifies goes
back where it was found and is adopted. Nothing that verifies is ever replaced. An install that
cannot be read back after it is committed is taken away the same way, and for the same reason: it
is moved first, read where nothing else can reach it, and put back if it verifies, because the
reading that rejected it can have failed only because a sibling was replacing the path as it ran. A claim as old as an abandoned stage is recovered by moving it away and reading who it
names: the rename is atomic, so what it moved is that instance's alone to read, and only the claim
whose name was read is the abandoned one. The name is read before the age, so the two cannot come
from different directories: a claim on the path is only ever replaced by a newer one, so an age that
reads old belongs to the directory the name came from, or to one it already replaced. A claim made in between belongs to an instance that recovered the
path first, and the instance that moved it takes nothing. The holder reads the claim again
immediately before it moves anything and releases it only while it is still the one that attempt
made, so an instance that lost its claim stops at the destination rather than after it. The sweep
leaves claims alone: it holds none itself, and would otherwise be one more unsynchronised writer of
the path the claim exists to serialise.

One thing the store cannot defend is an installed version, while released builds still carry the
manager this one replaces: their collector keeps the version they pin and the highest other one, and
deletes the rest whenever they start, reading no timestamps. A development instance running a
version in between loses it and downloads it again. The alternative -- a store of its own, filled by
copying every verified runtime across -- would keep a second copy of each CLI on every computer for
as long as both managers exist, which is the cost this store was made to remove, and the exposure
ends with the first release that carries the age rule.

An update that finds the version already in the store skips the transfer, not the activation: the
agent service has to be given the executable either way. Staging directories carry the pid and a
random suffix and are swept by age, never by name, so a sibling's install is not collected while it
runs. The manager stamps each version it takes into use -- the pinned one it verified, and the older
one it falls back to until the pinned one arrives -- and collection keeps anything stamped within two
days. Once the version it runs is `ready`, the manager keeps no older version to fall back on and stops
stamping the one it replaced, so that version goes when its last stamp leaves the window. Before
this, the store kept the last working older version of each CLI for good, and every update left two
copies on disk. When the computer has been awake for one check interval (one hour), the update check keeps
only what was stamped within three hours. So a version another instance or another
worktree's pin still runs is not removed; a collection that fails, as it does on Windows for an open
binary, never stops startup.

A provider that is off in this profile runs no CLI, so the manager does not stamp its versions. Pi
counts as in use while a key-only provider that runs on it is on. `ProviderRuntime.updateProviderCli`
uses the same rule: it installs Pi for that provider also when Pi is off, starts the key-only providers
that are on again, and does not start Pi. When all of them are off, it refuses the install. The
provider page in Settings of a provider that is off offers Delete (#3321), which removes every
version of that CLI and this profile's partial downloads of it, and leaves accounts and sign-ins alone. On a provider that
is on and runs the CLI that OpenBot downloaded, Delete first turns the provider off. An agent that
uses the provider stops it, as it stops the switch. It is refused while
the provider is on, while its download runs, and for a provider with an explicit CLI path. The same
age rule keeps a version another instance stamped, with one change: the manager remembers its own
last stamp of each directory, and a directory whose mtime is not later than that stamp counts as
unstamped. Otherwise the stamps this instance wrote before the user turned the provider off would
keep it for hours. A sibling stamp older than this instance's last one is hidden by it until the
sibling's next check stamps again. Each version is moved aside before it is deleted, so a version a
program holds open stays whole, and the removal then reports that it did not finish. The manager
stamps the version it activates, so an install it made in the same session is its own. Because a
provider that is off is not stamped, a sibling can collect its version; turning the provider on
reads the store again when that version is gone. Turning the provider on later downloads the CLI as
on first use. On a joined server the page uses the optional `provider-download-v1` routes, with the
same rules on the host.

Server settings > Storage shows the same downloads in its "Provider runtimes" cleanup row, for this
computer only. `removableRuntimes` answers the old versions and the download of each provider that is
off, counts a directory that is both once, and names those providers; a provider whose download runs
is left out. A provider that is on keeps its copy unless main reported a system version for it
(`setSystemVersion`): it then runs the user's CLI, so its copy runs nothing and counts as removable.
The row never moves a running provider to another CLI. `removeRemovableRuntimes` collects the old versions, then calls `removeDownload`
for each named provider at once, so each follows the rules above. A failure does not stop the
others; the error names the providers that failed, and the page measures again.

### Managed provider updates

The main process offers the version that the section above selects. The lock pins each provider
for `darwin-arm64`, `darwin-x64`, `linux-arm64`, `linux-x64`, and `win32-x64`; a platform with no pinned artifact reports
that it is not supported instead of offering a download. An older managed installation is display
metadata until the offered runtime passes the existing download and install checks. Runtime snapshots carry the previous version and an optional `availableVersion` through the
preload decoder. Cancellation and failure preserve the previous installation and its update offer.

Main updates the managed CLIs with no offer. After `startUpdateChecks`, each check (at start and
then each hour) starts the download of each managed CLI that has a newer version, before it sends its
status, so the renderer announces no offer. `providerUseChanged` does the same at once, for a provider
that is turned on or that stops using a CLI the user installed. When a check runs at that time, it starts
them after the check, so the download gets the latest version. Until a check starts the downloads,
`getStatus` does not offer the CLIs that it will update. A CLI the user installed, an explicit path and
an off provider keep the normal offer path. A failed update stays in `download-error` and is not started
again by itself. A cancelled update is not started again for the same version until the app restarts,
and stays offered. The decline is kept in memory only. The
download waits for idle agents through `updateRuntime`. The renderer shows a notification for such an
update only when it fails, with a Retry.

Provider settings show "Update all" in the Connected header when one or more providers that are on
have an offer. It calls `onUpdateProvider` for each of them, so it uses the same local or Team API path
as the Update button of one provider. The mobile server providers screen has the same action. Both leave out installer providers
such as Hermes.

`ProvidersProvider` starts the shared renderer runtime store for the active server. The store
announces each provider that gains an offer as one notification, from an effect over both the
runtime snapshot and the agent status, because the two arrive separately and either one can complete an offer. An explicit update opens
the same notification; revisioned snapshots move it through progress, failure, retry, and
completion. Only the crossing into "update available" is announced, so a dismissed notification
stays dismissed until the offer changes. Closing the notification does not cancel the download,
and later reports do not reopen it. A refusal that reaches neither the download nor the report it
makes - an update started while a workspace on another computer is open - is put on that same
notification with a Retry, because the user pressed a button and the outcome belongs on screen.
Fresh provider downloads retain their existing flow. These actions apply only to the local desktop
host.

A CLI the user installed themselves is not managed, but it still gets the update offer.
Each provider status row reports `cliSource`, and main passes the version of a `system` row to
`ProviderRuntimeManager.setSystemVersion`, which compares it against the offered version exactly as
it compares a managed installation. The row and the notification therefore use the one update offer,
the one Update button, and one entry point in the runtime store, `startProviderUpdate`. One path
runs behind it, whoever owns the CLI: the download installs the managed copy and
`updateProviderCli` activates it with `preferInstalled: false`, so it starts the copy it downloaded.
Later resolutions keep that copy while it is newer than the system install, which is left where it
is; when the user's CLI catches up, the user's CLI runs again. The user's CLI can be a launcher that
sets up its own environment, such as a `pi` script that picks `PI_CODING_AGENT_DIR` (#6327). The
status row therefore names the other CLI in `otherCliVersion`, and the Runtime section offers "Use
installed version". `chooseInstalledCli` saves the choice in the `installed` list of
`openbot-provider-use-v1.json`, and `chooseInstalledFirst` then runs the user's CLI also when the copy
is newer. The row then offers "Use OpenBot's version", and an update clears the choice. The offer
compares the release with the newer of the two CLIs, so a copy that is already the newest offers no
update. When the user's CLI goes away, main calls
`providerUseChanged`, which stamps the copy again, or reads the store when a sibling collected it. OpenBot never runs the CLI's own updater, so no version it offers depends
on another release channel. An explicit `OPENBOT_*_PATH` suppresses the offer, because that path
names the binary to run and the managed copy is not it. The owner comes from the last resolution of
the binary, not from the client that runs it, so a provider that is signed out still reports its own
install rather than reading as the managed copy. A failure keeps the reason the CLI gave, redacted,
in one error that goes to the provider row and to the caller - and on, through the Team API, to the
team's connected clients.

A hosted server (`OPENBOT_HOSTED_SERVER=1`, packaged Linux) has system Claude and Codex CLIs from its image, and the
image updates them at boot. That update can fail with no error, and the user cannot install a CLI
there. When a row is `outdated`, main calls `download` for the provider once per start, so the
managed copy replaces the old CLI with no offer (#4995). The row has no `cliSource`, because the
resolution failed. An off provider is left alone.

Codex keeps a lease on its state database backfill for 15 minutes, and a process that stops during
the backfill keeps it. Each Codex start in that time exits with "timed out waiting for state db
backfill", for any version. `ProviderRuntime` replaces that exit text with
`error.provider.codexStateBusy`, and an update whose new copy fails this way keeps the copy. Codex
gets `LONG_START_TIMEOUT_MS` on each start that has no wait of its own: at launch, also when the
launch starts all providers, and for an agent's own process. A stop in the request timeout during a
slow backfill (the first start after a hosted server's restore) starts the lease. At launch this
default is not a learned wait: a timeout after it gives the next start `LONG_START_TIMEOUT_MS` again,
not twice that time.

Every runtime the store reaches is on this computer: `window.openbot.providerRuntimes` addresses no
other one, while the agent status beside it describes whichever server is open. The store therefore
takes `isLocalServer`, and a workspace on another computer announces no offer and starts no update -
the same rule the provider row and the picker already follow. A server switch rebuilds that store,
so the version a user closed the notification on is kept by the notification module, which outlives
the switch: the offer is raised again on the way back only if the user never closed it.

Replacing the CLI is not a start, on either path: `#activateProviderClient` swaps the client of a
provider that has one, `#connect` connects one whose client is gone, and both skip
`onProvidersReady` for the replacement, because
that hook is restart recovery: it settles every unresolved delivery, and the other providers keep
running through the replacement, so a live turn would be recorded as `interrupted` - which
`MailboxStore.markTerminal` then refuses to correct. `onProviderResumed` schedules the deliveries
the replacement held back.

The update replaces the binary under a running client. A provider that has an agent in a turn -
a delivery on its way to one, which holds no turn id yet, or a context compaction, whose
`turn/started` `ContextCompaction.claimTurn` takes away from the agent - therefore makes the
update wait, as a restart the user asked for waits, before anything is downloaded. Main shows the
wait as a `downloading` runtime with no progress and the message `status.provider.updateWaiting`;
its Cancel aborts the wait. The wait does not hold new turns, so one long turn does not stop the
other agents of the provider; the update runs at the first moment with no turn. The check that finds
that moment also starts the hold, in one step. Background work also makes the update wait, for 4 hours at
most (`PROVIDER_BACKGROUND_WORK_WAIT_MS`). For Claude, this includes the time between the end of the last
background task and the turn that Claude starts to report it (`awaitsResultTurn`, #22005). If that turn does
not come, the idle release closes the thread after 15 minutes and the wait ends. When an update still cuts
such a turn, the next message tells the agent which work it lost. No turn may start on that provider until the new client is ready: the drain
scheduler skips an agent whose provider reports `isReplacingCli`, before it can reschedule the
delivery, and `onProviderResumed` schedules the held deliveries when the replacement ends, after a
failure as well as after a success.

## OpenCode and ACP

`src/backend/acp-connection.ts` owns ACP process transport. `acp-configuration.ts` owns
configuration and model discovery. `src/backend/acp-client.ts` owns session start/load,
streamed messages, permissions, tool bridging, and cancellation. `grok-client.ts` supplies xAI
login and billing hooks. The OpenCode driver starts `opencode acp` on the runtime OpenBot pins and
downloads, or on a CLI the user installed. Profile clients deny tool permissions.

A Workspace only ACP agent on macOS runs in a `sandbox-exec` profile that is fixed when the process
starts. `confineSpawnTarget` returns each path that the profile can let it write
(`sandboxWritableRoots`), compared without letter case and Unicode form, as the macOS disk does.
When the agent asks to change or delete files that are all outside of them, `AcpAgentClient` answers
`allow_once` and shows no card: an approval cannot let the sandbox write there (#23367). The sandbox
denies the write and the agent gets the error, as when the user pressed Allow before. OpenBot does
not refuse the request itself, because the Gemini CLI (1.6.0 to 1.6.3) ends the turn with no answer
after a refusal. The agent's instructions tell it to name the folder, which the user can add under
Folders. A move, a request with no path, a request that also names a file inside, and a relative path
with no chat folder still get the card. A path inside an allowed folder that the profile denies, such
as an excluded folder or a project settings folder, also still gets the card.

macOS refuses a sandbox inside a sandbox, and the Swift compiler starts each macro plugin in a
`sandbox-exec` of its own. So `confinedProcessContext` gives a confined process
`XCODE_XCCONFIG_FILE`, which names `resources/agent-runtime/xcode/workspace-only.xcconfig`. Xcode
applies `SWIFTC_DISABLE_SANDBOX` from that file to each target (#45262). A macro plugin then has the
same limits as each other command of the agent: the profile of OpenBot limits where it can write, but
not what it can read or its network access. A value that the user set stays. Xcode versions before 27
ignore the setting. Swift package manifests start another sandbox, which this file does not turn off.
Routine check scripts, and Claude and Codex, which start their own sandbox for each command, do not
get the variable.

`xcresulttool` unpacks each test result in `~/Library/Caches/com.apple.dt.Xcode/TestReport` and does
not use `TMPDIR`, so `confineSpawnTarget` lets a process write in that one folder. It leaves the folder
out when it is a link: a confined agent can replace the folder, and a link would open its target to
writes at the next start.

OpenCode 2.x keeps the MCP servers of a session for its directory after `session/close`, so the
stdio servers that each chat and subagent started stayed until OpenCode stopped (#9254). OpenBot
starts each stdio server itself (`mcp-stdio-relay.ts`) and gives OpenCode a Streamable HTTP URL on
127.0.0.1 with a bearer token. The sessions of one directory share the relay of each server, and the
last of them to close stops it and its process group.

OpenCode also has no way to remove a server from a directory: a new session with a shorter
`mcpServers` list keeps the servers it got before. The ACP client records the server names it sent to
the shared process for each directory and the agents that opened sessions there
(`holdsRetiredMcpServers`). In the same step it leaves out a server that the agent lost while the
session opened. A session with Computer Use, and a task from a linked server or an
MCP client, has its own process, so it is not in the record. After an MCP
change (access narrowed, a server turned off or removed), `AgentService` asks `ProviderRuntime` to
restart each provider that still holds a server none of those agents may use, with
`restartProviderWhenIdle`: running turns finish, new turns wait, and the new process gets only the
allowed servers (#25191). An agent with its own process (Workspace only on macOS, or its own provider
account) gets a new process at its next turn (`ensureAgentClient`). While another turn of that agent
runs or starts, the drain holds its new turns (`retiredAgentProcessInUse`), so no turn uses the old
process and no running turn loses it.
Added access does not restart. `scripts/opencode-mcp-access-narrow-e2e.ts`
drives the real OpenCode CLI.

OpenCode also keeps one `openbot` server for each directory, so the sessions of one directory share
its token in the local MCP bridge. OpenCode 2.x names the calling session in
`_meta["ai.opencode/sessionID"]`. A subagent calls with its own child session, so the ACP client gives
each child session of an `opencode/session/child_update` to its root chat (`linkChildSession`), and
the bridge sends the call to that chat. With two or more busy chats in the directory, the bridge
refuses a call from a session that it does not know. OpenCode 1.x names no session, so each call was
refused then (#28861). `sessionProcessesBefore: "2.0.0"` gives each chat of OpenCode 1.x its own
process and its own bridge token, as for Hermes. On Linux with 1.19.6, one more open chat then used
about 275 MB instead of 20 MB, and opened, or opened again after an idle release, in about 3 s instead
of 0.3 s. An idle chat closes with its process, so the cost follows the busy chats. These chats stay
in the `holdsRetiredMcpServers` record, except a chat with Computer Use. When the process of such a
chat stops in the middle of an answer, the turn error carries `answerCut`, and `TurnLifecycle`
continues the answer one time, as after the exit of a shared process. OpenCode gives a server 30 s to
connect, then continues without it and does not connect again while the settings stay the same
(#10749). When the bridge did not list its tools within that time after the session request, OpenBot
gives the directory a new token and resumes the session once. The earlier tokens stay valid until the
last session of the directory closes.

Antigravity waits 5 s for the servers of a session, then opens it without them and gives no error. A
sent tool list is thus no proof that the CLI has it. From 1.5.31, the bridge adds one empty page to each
list, and the request for that page shows that the list arrived (`mcpListLimit.confirmsSince`). A session
that opened after more than 5 s, and in which a server did not ask for that page within 5 s of the first
request of the CLI, opens again in a new process (#45872). While the `openbot` server is still missing,
the session opens again after 5 s and after 15 s. Then the message fails before OpenBot sends it, so the
agent does no work without the tools (#46984). After such a failure, a chat opens again only once, with no
wait, until a session has the tools. A read of the history also does not wait.
`scripts/antigravity-mcp-load-failure-e2e.ts` covers these cases.

OpenCode opens the remote MCP connections of one URL one at a time, across all folders of its process.
Its headers do not count, so 21 mailboxes at one URL in 5 agents make one line of 105 connections, and
one server that does not answer holds each agent for 30 s in turn (#19831). A session opens only after
all its servers connected or failed, so a long line reached the 5-minute limit of a session open.
`acpMcpServers` adds a URL fragment to each remote app of an OpenCode session: a hash of the
saved app and the agent folder. An HTTP client does not send a fragment, so the server sees no
difference. From 2.5.0, OpenCode shares remote connections between folders by default and has the URL in
the key of a shared connection, so the hash then has only the saved app. It shares only with a server
that speaks MCP 2026-07-28: with an older server, agents still wait in line for the same app there, but
not for other apps at that URL. The same agent folder always
gets the same value, because OpenCode connects again when the URL of a server changes. OpenBot's own
addresses (the stdio relay, the sign-in proxy and the local MCP bridge) get no fragment. A server
that accepts only a few new connections at the same time can refuse some of them with HTTP 429; the
agent then works without that app until its next connection. `scripts/opencode-mcp-reconnect-e2e.ts`
drives the real OpenCode CLI; its side-by-side cases run only before 2.5.0, because the shared attempts of
later versions do not wait in line.

OpenCode saves the tool list of each MCP server in the `kv` table of `opencode.db` for 30 days, with a
key made from the URL and the headers. Each OpenCode process reads all of these lists once while it
holds the write lock, and the other processes lose a write after a wait of 5 s (`database is locked`,
#28616, #34273). So `opencode-host.ts` keeps the addresses until OpenBot stops, also when it releases an
idle OpenCode client: `AcpAgentClient` takes a bridge and the relay addresses (`mcp-relay-addresses.ts`)
at its start and parks them at its stop. Two running clients never share them. The port stays open and
refuses the token while no session of the directory is open. Nothing is saved on disk, so an OpenBot
restart adds one list for each directory and server.

A stdio server gets a new token when it did not list its tools, because OpenCode does not connect again to
a server that failed with the same settings, and when its tools or instructions changed since the last
session, because OpenCode shows the list that it knows. When the last session of a directory closes,
the relay stops the server and puts the MCP session of OpenCode in the same standby as a new session of an
equal server (`mcp-stdio-lists.ts`): the next tool call starts the server. When a session opens there again,
the relay starts nothing while the remembered lists are valid. When they are not, or when the program, the
settings or the environment of the server changed, the relay starts the server first and compares all pages
of its lists. This check ends after 10 s, and the server then gets a new token. OpenCode 2.7.0 closes its MCP session with the chat, and each new OpenCode process connects
again; OpenCode then gets the server that the relay started. A server that asks its client a question during
this check, such as `roots/list`, starts one more time, because the relay cannot answer for OpenCode. A
server that stops by itself also goes to standby, so OpenCode does not connect again: a new connection cuts
off the other calls that run at the same time. A server whose tools change while a session of the directory
is open keeps its address, as before.

`opencode-tool-list-cleanup.ts` removes the lists that earlier versions left. This is the only write of
OpenBot to `opencode.db`. It runs one time for each OpenBot start, in a worker thread, when OpenBot starts
and the database has 200 lists or more. It deletes only `mcp/tools/` keys that OpenCode did not update for
a day, 20 in one transaction, with a lock wait of 100 ms. It tries for 10 minutes while the database is
busy. At launch, OpenCode starts when the cleanup ends, at most 3 minutes later, and no other provider
waits for it. Connect, a code sign-in, a key change and turning OpenCode off end this wait. When OpenCode
then does not start, OpenBot releases the threads that lost their work, as at a launch with no wait. It does nothing when the `kv` table has other columns. The lists are a cache: OpenCode saves
a list again when it connects to the server. `scripts/opencode-mcp-address-reuse-e2e.ts` and
`scripts/opencode-tool-list-cleanup-e2e.ts` (`OLD_LISTS=<count>`) check both parts with the real CLI.

The relay does not cover the MCP servers in the user's own OpenCode config. OpenCode starts them one
time for each directory, and keeps them until the directory has had no session activity for
`experimental.location_idle_timeout` (60 minutes by default). OpenBot keeps one OpenCode process for
all agents, so on a busy server each agent folder kept its own copies, and the memory guard held
messages (#20781). For OpenCode 2.4.3 and later, `opencode-agent-defaults.ts` sets the value to
10 minutes, the same as the idle stop of a provider CLI. A running session or a background job keeps
a directory loaded, and the next message starts the servers again. Older releases accept the key
(since 2.1.2), but their ACP adapter does not add the session's MCP servers again after an unload,
so the next message could lose OpenBot's tools; on 2.2.5 the E2E also saw the first message after an
unload without the config server's tool. 2.4.3 adds them again on `location.shutdown`. The value goes in the
`OPENCODE_CONFIG` file, so a value in the project's `opencode.json` wins. The driver adds no value when
a global config file sets one, also `false`, or when the user sets `OPENCODE_CONFIG`. An
organization's remote config comes before that file, so OpenBot's value replaces a value set there.

OpenCode 1 sends the input schema of each app tool to the model. OpenCode 2 keeps them out of the
request (Code Mode), except for a server with `"codemode": false` in the user's own config. Some models,
such as Muse, refuse the full request when one schema refers back to itself ("Recursive JSON schemas
are not currently supported"), and others accept it, so OpenBot does not hold back such an app before
the chat (#36418). On that refusal from OpenCode 1, `#leaveOutLoopingApps` in `acp-client.ts`
checks the agent's apps with `McpToolCheck`, opens the session in its own process without the apps
that have a loop, and sends `REPEATED_REQUEST_NOTE`. The note does not repeat the user's message,
because OpenCode keeps a failed prompt in the session. A new process is necessary: OpenCode 1.18.35
keeps an app for each directory, so the same process still sends its schemas after the session opens
again without it. After an idle release the chat opens with
the app again, and the same recovery runs. The check does not start the local apps of a confined agent.
When it finds no app with a loop, or the session does not open, the turn fails with `error.provider.opencodeToolFormatRefused`.

OpenCode has its own discovery for the provider IDs `ollama` and `lmstudio`. It asks the server for its
models at start and every 30 seconds, and builds the models again when the answer changes. A model with
no `variants` in the config has Low, Medium and High until the first answer, and no effort after it.
OpenBot sets the model again before each turn, which makes OpenCode drop an effort that is gone. But when
the change comes after that, the next model request of the turn fails with "Variant unavailable for
<model>: <effort>" (`provider.no-route`; seen on 2.4.5 and 2.6.7, #19653). On that error,
`#continueWithoutGoneEffort` in `acp-client.ts` sets the model again and sends `CONTINUED_REQUEST_NOTE`
one time in the same turn.
The session keeps the user's message and the tool results, so the note repeats neither. OpenBot cannot
set the model of a session that OpenCode opened for a subagent: when the agent continues such a
subagent, the agent gets the error as the subagent's result.

Linux refuses to start a process when one variable has 131,072 bytes or more (`spawn E2BIG`), and many
models of custom endpoints make `OPENCODE_CONFIG_CONTENT` that large (#43900). Above 120,000 bytes,
`openCodeConfigEnv` puts the config in `OPENCODE_CONFIG_CONTENT_PART_<n>` variables, and
`OPENCODE_CONFIG_CONTENT` holds only their `{env:…}` references. OpenCode 1 and 2 insert such a value as raw
text before they read the JSON, so the config keeps its place in the order. They do not look for references
in the inserted text, so a reference that the user typed stays in `OPENCODE_CONFIG_CONTENT`. A `{file:…}`
reference cannot hold the parts: OpenCode escapes the file text as a JSON string.

On Windows, OpenCode picks PowerShell 7 first and accepts its Microsoft Store alias in `WindowsApps`.
Its process service (`@opencode/pty` 0.6.0) starts that alias only some of the time: Windows refuses it
with error 5 while another process of the Store package runs (anomalyco/opencode#64803). When `pwsh` on
the `PATH` is only that alias and `SHELL` is not set, `opencode-windows-shell.ts` sets `SHELL` to
Windows PowerShell in `System32`. A `shell` in the OpenCode config comes before `SHELL`, so the
user's choice still wins. OpenCode has no variable of its own for the shell, so the commands and the
stdio MCP servers of these agents also see this `SHELL`; GNU make on Windows reads it. Remove this
when an OpenCode release ships anomalyco/opencode#64901.

OpenCode 2.3.0 and later start each shell command through a helper process, `opencode-pty`. A helper
that answers after 5 s makes the step fail with "opencode-pty request timed out", but the command can
still run (anomalyco/opencode#73031, seen on Windows, #41190). On Windows, `opencode-windows-shell.ts`
sets `OPENCODE_PTY_BIN` to a path that cannot exist, so OpenCode uses its own fallback and starts the
command directly. A value that the user set stays. OpenCode then writes "process daemon unavailable"
to its log for each command, and the commands of these agents see the variable. Remove this when an
OpenCode release no longer reports a late answer as a failed command.

OpenCode adds its own system prompt, tools, skill listing and Code Mode catalog to each request of an
agent. `opencode-agent-defaults.ts` denies the parts that an OpenBot agent does not use: the
`question` tool (OpenBot has `ask_user`), the `opencode_list_mcp_resources` and
`opencode_read_mcp_resource` tools (each request is smaller without them; the Computer Use driver
serves its guide as a resource, so the instructions give an OpenCode agent the steps instead), and the
`report` and `opencode` skills. These rules go in an `OPENCODE_CONFIG` file in the provider state folder, not in
`OPENCODE_CONFIG_CONTENT`, so a rule in the project's `opencode.json` comes after them and wins. The
global config (the XDG folder and `OPENCODE_CONFIG_DIR`) comes before that file, so the driver leaves
out each rule that a global name or pattern matches, also in an agent's rules. The global catch-all `"*"` only sets how OpenCode asks for tools and does not count.
When the user sets `OPENCODE_CONFIG`, or a global config file cannot be decoded, OpenBot adds no rule.
The `models` tool, the `explore` agent and all OpenBot tools stay; with two tools gone, the Code Mode
catalog shows 14 of 16 OpenBot tools, not 13, and `search` still finds the others. On OpenCode 2.2.6
a one-reply request goes from 5,987 to 5,288 o200k tokens (−11.7%), and a read-then-reply task from
12,130 to 10,732. `bun run bench:opencode-prompt-settings` runs the real driver and CLI against a fake
model on loopback in temporary XDG folders and reports the tokens, tools, skills and catalog of each
variant in `.openbot-build/opencode-prompt-settings-bench/report.json`. `bun run smoke:opencode-agent`
runs one agent turn with the core tools, a subagent and an OpenBot tool through `execute`, then checks
that global and project rules of the user win, in `.openbot-build/opencode-agent-smoke/report.json`.

Grok `agent stdio` ignores `--tools` and `--disallowed-tools`, so only environment and `config.toml`
switches remove a Grok feature. At each spawn, `grok-client.ts` turns off four features that an
OpenBot agent does not use: feedback (`GROK_FEEDBACK_ENABLED`), workflows (`GROK_WORKFLOWS`), the
turn summary (`GROK_TURN_SUMMARY`) and the skills of `~/.claude/skills` (`GROK_CLAUDE_SKILLS_ENABLED`).
An environment value wins over every Grok config layer, so OpenBot sets a switch only when the
user's environment and the layers below it (`$GROK_HOME/managed_config.toml`, `$GROK_HOME/config.toml`,
`GROK_CONFIG_PATH` and `GROK_CONFIG`) all leave its key unset. When a layer does not read or parse,
OpenBot sets no switch. A user can turn each feature back on in `config.toml`. On Grok CLI 1.0.70
and Grok Build Fast, feedback and workflows cost 1,707 prompt tokens in each request, the turn summary
is one more request of about 1,600 after each turn, and one developer's Claude skills cost 2,811 in
each request. The image, video, search, subagent and question tools stay: together they cost about
6,100, but an agent can use each of them. The session title request (about 500) has no switch. `bun run bench:grok-prompt-settings` measures these features
through a local proxy and a copy of the user's Grok login without its refresh token.
`bun run smoke:grok-agent` checks that an agent can still use a skill, the file and terminal tools,
a subagent and git, and that the user's `config.toml` value wins.

Grok must ask OpenBot before a tool that needs approval, so that the agent's access decides. The
`--permission-mode default` argument is not sufficient: Grok also reads `permissions.defaultMode` from
`~/.claude/settings.json`, and the value `auto` starts its Auto mode. Then Grok's own reviewer decides, and
a refused call fails with "Auto mode blocked this action" before OpenBot sees it (#18789). After each
session that Grok opens or restores, `openedSessionNotice` in `acp-flavor.ts` sends
`_x.ai/yolo_mode_changed` with `yolo_mode` and `auto_mode` set to `false`. Grok's terminal app uses the same
message for a mode change, but the Grok documentation does not describe it. The mode is lost when the Grok
process ends, so OpenBot sends the message again after a restore. No `_meta` field or environment
variable turned this Auto mode off on Grok CLI 1.0.116. `bun run test:grok-auto-mode` runs the real CLI
against a local stand-in model, with no account, and reports in `.openbot-build/grok-auto-mode-e2e/`.
Run it after a change of the Grok CLI: `GROK_CLI=<path>` selects a version.

Grok keeps an item that the model refuses, such as a tool call with a bad name, in its session and sends it
again with each message. Grok's own `_x.ai/session/repair` does not remove it (checked on Grok CLI 1.0.122).
So a Grok HTTP 400 with the cause `invalid_request` is a refused request (`isGrokRefusedRequest` in
`acp-flavor.ts`), as a general OpenCode refusal is: the turn continues one time in a new session with the chat
history, and a second refusal shows `error.provider.grokRequestRefused` (#44467). An API key, limit, balance,
model or context error is not one. When an automatic backup model can take the message, the backup keeps
priority.

The pinned runtime is OpenCode 2 (`@opencode/cli`). Its platform tarballs carry no licence file, so
the stage step copies `LICENSE` from the `opencode-ai` tarball that `licensePackage` in
`native-runtime.lock.json` names. Every OpenCode install on the computer shares
`~/.local/share/opencode/opencode.db`. OpenCode 2 renames the `session` table of an OpenCode 1
database to `session_v2` (2.4.2 has this migration), and a database that it creates has no `session`
table. OpenCode 1 then refuses to start with "Database is not empty and has no session table"
(OpenCode issues #53221 and #61106); `ProviderRuntime` replaces that exit text with
`error.provider.opencodeDatabaseNewer`. When OpenBot's copy fails three starts in a row, the
installed CLI runs in its place only when it has the same major version: an installed OpenCode 1
does not run after OpenBot's OpenCode 2, and the user can still select it in Settings. The reverse
also holds: when OpenBot selected an installed OpenCode by itself because its version is the same or
newer, and that CLI fails three `initialize` starts in a row, OpenBot's copy of the same major
version runs in its place. A launcher that exits gets these starts through the start retry, with no
user action, and so does OpenBot's copy after the switch or after a click on its button. The switch
stays in memory and an update of OpenBot's copy keeps it. The Version row always offers the other
OpenCode, also when both versions are the same: "Use installed version" is saved, and "Use OpenBot's
version" runs until OpenBot restarts or the copy fails three starts in a row. When the other
OpenCode does not start after such a click, the one that ran stays in use and the click is undone.
When both fail after the automatic switch, a refresh or a restart of the provider tries the
installed one again, and so does the next message after the copy failed three starts. OpenBot does
not move OpenCode to a separate database, because the threads would lose their sessions. OpenCode 2
differs from OpenCode 1 on the wire in three places that `acp-client.ts` handles: a missing session
is `-32602` "session not found: <id>" instead of an `-32603` service failure; `session/resume` can
fail with `ServiceUnavailableError` while the CLI starts (OpenCode issue #57204), so it is tried once
more after two seconds; and a model name starts with the provider id, not its name, so
`openCodeModelName` restores the group name.

OpenCode has no login step OpenBot can drive, because the account is one key: a spawn without it
lists the free models, and a spawn with it lists the paid Go catalog. OpenBot sends the stored key
only as `options.apiKey` of the `opencode-go` provider in `OPENCODE_CONFIG_CONTENT`, never as
`OPENCODE_API_KEY` or on the free `opencode` provider. OpenCode gives the free tier its anonymous key
only while that provider has no key, so a refused key there failed every free model with
"provider authentication required" (#7550). So `AcpAgentClient` derives `#signedIn` from the models
`session/new` returns, not from a credential, and a keyless OpenCode reports `available`.
`AcpProviderOptions.extraEnv` is read at every spawn, which is what lets a key saved in Settings
reach the next process with no other plumbing, and what carries `OPENCODE_DISABLE_AUTOUPDATE` to a
managed install so the CLI cannot update past the pin. `src/main/provider-credential-store.ts` holds
that optional key, encrypted by `safeStorage` in a `0o600` envelope under `userData`.

Without the `openbot-go-key` plugin (see below), OpenCode uses its own key before that config key: the
newest active `credential` row (OpenCode 2.4 also copies an `auth.json` key into that table once, when it makes its database), then
`OPENCODE_API_KEY` (checked on OpenCode 2.2.5 and 2.4.1, #15988). An old `OPENCODE_API_KEY` in the
host's environment, for example in a server's service file, thus shadowed the key saved in Settings.
With a stored key, `clearedInheritedOpenCodeKeyEnv` sets an inherited `OPENCODE_API_KEY` to an empty
value, which OpenCode treats as no key: the `opencode-go` provider uses the stored key, and the free
tier keeps its anonymous key as #7550 requires. A paid Zen model that used only that variable is not
listed while a key is stored.
Only a status (`missing`, `saved` or `unreadable`) crosses IPC; no getter returns the key. A file the store cannot read does not stop
startup: OpenCode runs keyless, Settings reports the key as unreadable, and the file stays until the
user saves or removes a key. The store writes a change to disk before it changes memory, so a
failed write changes neither. `ProviderRuntime.changeProviderCredential` applies a key change inside
the provider's serialized connection command. It refuses a provider that is running a turn, holds
deliveries while it writes, and reports success only after a new process runs with the new key.
Claude is the exception: its key also changes during turns, with no hold
([`claude-api-key-v1`](servers.md)).

OpenCode reports OpenCode Zen and OpenCode Go as a single catalog, on the separate endpoints
`opencode.ai/zen/v1` and `opencode.ai/zen/go/v1`, and OpenBot supports only Go. The saved key goes
only to the `opencode-go` provider, so OpenCode lists a paid Zen model only when the user signed in
to Zen in OpenCode itself (`opencode auth login`). That sign-in buys the model, so the catalog shows
each model that OpenCode lists. Checked in OpenCode 2.2.5 and 2.3.0: a key on `opencode-go` lists
the Go models and no paid Zen model (#6185).

The anonymous-key filter of OpenCode turns off only a model whose token price has an input cost
above 0. A Zen image or video model has its price under `cost.image`, so OpenCode lists it as `input
0`, keeps it, and offers its `generate_image` (2.2 and 2.3: `experimental_image_generate`) and
`generate_video` tools to a free model. The OpenCode service refuses each request with "Invalid
credential" or "Missing API key" (#15281, #6432). OpenCode Go has no image or video model, so the
Go key does not help. When `hasOpenCodeMediaSignIn` finds no sign-in that can pay for these models,
`openCodeAgentConfig` sends `experimental.image_generate` and `experimental.video_generate` as
`false`, which removes both tools. OpenBot's own `generate_image` and `generate_video` (OpenBot
credits) stay, and their guidance sends an agent to them when it has no media tool of its own.

A key keeps the tools only when its provider can pay for image or video models.
`readOpenCodeMediaProviders` reads OpenCode's own catalog from `opencode.db` (the newest kv
`models-dev:v<number>:catalog`). In the old layouts `body` is a record of providers with `env` and
`models`, or that record as a JSON string. In the new layout (v10) `base` is a gzip JSON list of
providers with `info.id`, `environment` and `models`. The check keeps the providers that have a model
of type `image` or `video`, with their key names. A provider entry or a model entry that does not decode is skipped. The result is cached
until the catalog `digest` changes, and only when the catalog row has the same `digest` as its
`:meta` row. A Zen key (`opencode`, `OPENCODE_API_KEY`) always counts. Before OpenCode stores a
catalog (its first start, or `OPENCODE_DB=:memory:`), or when the catalog cannot be read, the check
keeps the earlier rule: any `*_API_KEY` variable, and any key except an `opencode-go` key, keep the
tools, so a working provider key does not lose them. With a catalog, the check counts a
non-empty `*_API_KEY` variable that the catalog lists for such a provider, an `auth.json` entry or an
active `credential` row for such a provider, a custom endpoint with a key or headers whose id is
such a provider (`hasCustomProviderMediaKey`: the id `openai` gets the OpenAI image models of the
catalog), and a user OpenCode config (the global config files or `OPENCODE_CONFIG`) that sets an
`apiKey` for such a provider, sets `experimental.image_generate`/`video_generate`, or that OpenBot
cannot decode. A key for a provider with no image or video model, such as a custom endpoint for a
text model or a DeepSeek or Anthropic key, does not keep the tools: OpenCode would offer only the
Zen image model, and the image job would fail with "Invalid credential" (#17402). Checked with the
real OpenCode 2.4.2 and the catalogs of 2.4.2 and 2.2.5. `test:opencode-expired-key` checks the
config with a seeded catalog and with no catalog.

Before 2.5.1, OpenCode adds the text setting `provider: "openrouter"` to an `openrouter` provider that uses the
OpenAI-compatible package: a custom endpoint with that ID, or the user's own config. It copied the setting into
each image and video request, and OpenRouter accepts only an object there, so each job failed (#30042). For these
versions, the plugin folder `opencode/openbot-media-provider` of `provider-state`
(`opencode-media-provider-plugin.ts`) gives the OpenRouter image and video models an empty `provider` object. A
`provider` object that the user set on such a model stays, and chat models do not change. Checked with the real
OpenCode 2.4.5, 2.4.6 and 2.5.0.

OpenCode replaces a picture for a model that reads only text with "ERROR: Cannot read image (this
model does not support image input). Inform the user.", and the agent then reported that error
(#25673). So `AcpAgentClient` replaces the pictures of an OpenBot tool result with a neutral note
when the model of the thread reads only text, and a browser `snapshot` takes no picture.
`openCodeModelReadsOnlyText` reads the inputs from the newest `models-dev:v<N>:catalog` row of
`opencode.db` (a JSON `body` up to `v4`, a gzip and base64 `base` in later versions), or from
`models.json` for OpenCode 1.x. The row is up to 16 MB, so a worker thread reads it, once for each
catalog digest. An input such as `image/png` counts as an image. The picture stays when OpenBot does
not know the inputs, when a global OpenCode config or the project's `opencode.json` sets the model,
for a subagent, which can have its own model, and for LM Studio and Ollama models, whose inputs come
from the local server. A failed read is tried again after 1 minute. A saved custom provider uses its own Accepts setting.
`smoke:opencode-agent` checks a built-in text-only model with a real OpenCode.

OpenCode first lists the models of a cached or built-in catalog and fetches the new catalog in the
background, about 3 s later. A first start of OpenCode 2.2.5 listed 80 of 88 models. The OpenCode
driver thus sets `catalog.relistAfterStart`: the list is read again 5 s after each start, and agents
do not leave a model that only the first list lacks. When the catalog fetch takes longer, for example
right after the computer wakes, also the second list lacks new models (#16212). So for a provider with
`catalog.partialListAtStart`, an agent leaves its model only when two starts in a row do not list it
(`moveAgentsOffModelsUnlistedTwice`). The count is kept in memory, so the first start after an
OpenBot restart never moves an agent. A model that is really gone moves at the next provider start,
for example after the idle release.

Antigravity asks Google for the models of the account once for each process. A new session, a resume and a
refused model in the same process all give the old list, so a model that a plan upgrade adds did not show
until a restart (#16768, checked with the real 1.5.31 and 1.6.4). The driver sets
`catalog.listFixedAtStart`: the 10-minute read starts a short-lived process, resumes the kept model list
session in it, and stops it. Later reads of that client keep this list. After an idle stop,
`rereadStoppedModels` does the same read with a short-lived client. An added account is read while an agent
on it runs. These reads have their own timer (`#fixedListsReadAt`), because a start of any other provider
moves the shared one. An agent's own client has no such read: when an open chat refuses a model that its
client does not list, the client reads the list one time in a new process, and then opens the session again
(`#reopenWithModel`). These reads only add models, because a Gemini list can be partial (#21781). A model
that is gone leaves the list at the next provider start. One read took about 1.5 s, 250 MB of memory and 1
MB of disk writes on Linux.

The same partial list is the session's model list right after a start. Before a turn, `applyConfig`
fails a model that the session does not list (#11964), so a queued message failed with "does not
offer" although OpenCode offered the model a moment later (#15963). OpenCode reloads its catalog when
it gets a model that it does not list, and refuses a model that is still missing with -32602 and
`data.modelId` (OpenCode 1.19 and 2). The OpenCode flavor sets `modelNotOffered` to match that
error, so OpenBot sends the model and lets OpenCode decide. That refusal fails the turn with
`ProviderModelNotOfferedError`, and so does a reply whose model list still does not have the model:
OpenCode 1.15 sets any model with no check. Other ACP agents keep the check before the send, because Antigravity
kept its own model and gave no error for a model that it did not list (#11797). Antigravity 1.5 can still refuse a
model that its session lists: the model change gets -32602 `Unknown model ID: <id>`. The Antigravity
flavor sets `listedModelRefused` to match only that error, so the refusal also becomes
`ProviderModelNotOfferedError`, and the agent moves to its next backup model (#20373).

`UsageLimitGate.notOffered` holds the refused model of that provider account for 10 minutes after
the first refusal. After two refusals in a row, the agents on the model move to another one with the
note `status.agent.modelSwitchedForRemovedModel` (#27374). A second refusal that comes after the
first hold ended starts a hold with no end. Refusals during the first hold, for example of two
agents that start together, keep the 10 minutes. The time alone is no proof that the provider offers
the model again: with a hold that ended, the agent went back each hour, and with no ready backup,
one message failed each time (#39194). These end the hold: a confirmed list without the model
(`releaseUnlisted`), so the agent goes back when a later list has it again, a completed turn on the
model, a new sign-in in OpenBot, or a restart of OpenBot. A refusal that can end by itself, such as
an expired sign-in in Hermes (`modelRefusalMayEnd`), keeps a hold of 10, 20, 40 and at most 60
minutes. A person can still select the model: for the agent (`chosen`), or for a thread or a routine
(`LaneModels.chosenByPerson`). The hold does not count for that agent, thread or routine while the
selection is newer than the last refusal (`#removalFor`), and it stays for other work until a turn
completes. When the model that the agent runs on then fails or reaches a limit, a saved return model
with a hold with no end is dropped, and the agent goes back to the model that it left
(`#returnIsGone`). The list right after a provider start can be partial, so it does not end the
hold, and neither does the list of an added account until its running agent listed its models. An
open session keeps the model list of its start. When only that list misses the model, the ACP client
opens the session again one time and checks again before it refuses (`#mayListModelAgain`), except
while the session has background work.

The refusal is not final while OpenCode still loads the plugins of the agent's folder. OpenCode adds
custom providers after its plugins. It waits up to 5 s for them on each request, then answers with the
same -32602, although it lists the model a moment later (#35690, OpenCode 2.6.6). A loaded OpenCode
refuses a missing model in less than 0.3 s. So the flavor sets `loadingRefusalMs`: when a refusal took
at least 4 s, `applyConfig` asks for the model again, for up to 45 s (`MODEL_LOAD_WAIT_MS`). A quick
refusal, or a refusal at the end of that time, fails the turn as before. The 45 s cover the four tries
of the account's provider list (see `openbot-account-models` below). When OpenCode answers only
after it finished its load (anomalyco/opencode#68905), this wait can go.

The CLI reports no Go quota over ACP. `readOpenCodeGoUsage` (`src/backend/opencode-usage.ts`)
sends `opencode.ai/zen/go/v1/usage` the key the CLI uses. A saved key is the only key: the CLI
applies config `options.apiKey` last. With no saved key, it reads the CLI's own keys in the order
T3 Code uses: the active OpenCode Console row (`integration_id = 'opencode'`, `type: "key"`, no
self-hosted `metadata.server`) in the `credential` table of `$XDG_DATA_HOME/opencode/opencode.db`
(or `OPENCODE_DB`), then the Go key: the `opencode-go` key of `auth.json` (or `OPENCODE_AUTH_CONTENT`,
which also skips the database), or `OPENCODE_API_KEY` when that has none (#3548), then the `opencode`
key of `auth.json` with no self-hosted `metadata.server` (#16230). OpenCode 1 keeps the Console key only
there; OpenCode 2 copies it into the `credential` table once. A 401 or 403 tries the next key, and Go
answers 403 for a key with no Go subscription. The
database is opened read-only with a 100 ms busy timeout, because Effect cannot interrupt a blocked
SQLite call. `scripts/opencode-go-usage-e2e.ts` covers it.
The OpenCode Go, Cursor and Kimi usage requests run in the OpenBot process, not in the CLI, and Node's
`fetch` ignores the proxy variables that the CLI obeys. So behind a proxy chat worked and the usage row
showed that it could not read usage (#26974). `withUsageFetch` (`src/backend/usage-fetch.ts`) sends them
through the proxy of the app environment, with the dispatcher and the rules of the API key checks
(`proxyDispatcher` in `src/backend/provider-api-key-checks.ts`). With no proxy for the request, it is the
plain `fetch` as before.

`opencodeModelRank` (`src/backend/agent/provider-models.ts`) reorders that catalog, because a provider with no
`defaultProviderModel` runs the first model of its list and OpenCode reports the third-party
services the user signed in to before its own — so the fallback used to pick a model behind a token
OpenBot can neither see nor refresh. It sorts free models first, with
`OPENCODE_RECOMMENDED_FREE_MODELS` (`packages/contracts/src/agent-providers.ts`, chosen by
`bun run bench:opencode-free-models`) ahead of the rest in their order, then OpenCode's own paid models, then everything behind a separate sign-in. Inside one
tier the newest version comes first. The sort is stable, so the CLI's order stays between models of
one version.

When a fresh catalog no longer lists an agent's model, `moveAgentsOffUnlistedModels`
(`src/backend/agent/custom-endpoints.ts`) moves the agent on the same provider: to the listed model
whose effort the saved id names (`effortVariant`), else to the newest listed model of the same family
(`newestOfFamily`: the id without versions, dates and effort words, so `claude-opus-4-6` goes to
`claude-opus-5-5`), else to the default or the first model. Between two models of one version, the one
with the same variant wins, so `claude-opus-4-6-thinking` goes to `claude-opus-5-5-thinking`. The effort
that the saved id names, such as `high` in `gemini-3.1-pro-high`, comes before the stored effort.

Free means a display name ending in "Free", or an id in a short explicit list
(`opencode/big-pickle`): `model/list` carries no price and neither Go endpoint authenticates.
`isFreeOpencodeModel` in `packages/contracts/src/agent-providers.ts` is shared with the picker badge in
`packages/ui/src/components/provider-model-options.ts`, so a badge and a default cannot disagree
about what costs money. A model of a custom endpoint that Pi runs gets the badge by the same name
rule (`isFreeOpencodeModelName`). Pi gets cost 0 for each endpoint model, so its cost does not
show that a model is free.

A keyless OpenCode still lists models whose provider has no sign-in. OpenCode 2.1.1 fails a turn on
one with `-32000` "provider authentication required" and no provider ID. `OPENCODE_ACP_FLAVOR`
maps that code to `error.provider.opencodeAuthRequired`, which names the provider from the model ID
before its first `/` and lists the fixes: a Free model, a Go key, or `opencode auth login`.
OpenCode 2.2.5 sends the same error, with no reason, when OpenCode Go refuses a key, such as an
expired one (#9095). OpenBot sends its saved key only to OpenCode Go, so with a saved key and an
`opencode-go/` model the client's `savedKey` option makes the flavor show
`error.provider.opencodeKeyRefused`. With no saved key, a refused key and a missing key look the
same in this error, so the flavor uses the stored refusal below to tell them apart.

OpenCode 2.2.5 sends a 401 and a 403 as the same `-32000`, but it keeps the provider's status in the
newest `session_message` row of the failed turn (`{"error":{"type":"provider.auth","status":403,…}}`).
OpenCode Go answers a bad key with 401, and refuses a valid key with 403, for example when the Go
plan is not active or the network is blocked. The client's `providerRefusal` option reads that
row read-only (`readOpenCodeRefusal` in `opencode-usage.ts`), and with a saved key a 403 shows
`error.provider.opencodeGoRefusalReason` with the reason of OpenCode Go (#46954), or
`error.provider.opencodeGoRequestRefused` when there is no readable reason (#12281). No row, another
status, or a database that cannot be read keeps `error.provider.opencodeKeyRefused`. A chat app never
posts the reason: `chatFailureReason` gives it `error.provider.opencodeGoRequestRefused`, or the general
failure text when the reason names an invalid, expired or missing key.

With no saved key and an `opencode-go/` model, a stored 401 or 403 shows
`error.provider.opencodeGoRefusalReason`: OpenCode Go refused the request, and its reason (#39897). The
reason goes through the client's redaction, and the whole text stays under the 300 characters of the
chat in every language. When the reason is a web page, raw JSON or one word, a 403 shows
`error.provider.opencodeGoRequestRefused` and a 401 shows `error.provider.opencodeKeyRefused`. With no
stored 401 or 403, or a 401 that asks for a key when OpenCode has none, the text stays
`error.provider.opencodeAuthRequired`. OpenCode 2.6.7 sends a 403 that names the workspace and the state
of the plan as `-32603` with `errorName` `provider.go-access` and the reason in the message. It shows the
same text, also with a saved key.

OpenCode 2.2.5 sends an HTTP 400 of a provider as `-32603` `Internal error: Invalid request parameters`
with `errorName` `provider.invalid-request`, and keeps the provider's reply only in the same row
(`{"error":{"type":"provider.invalid-request","status":400,"response":{"body":…}}}`). For this error
the flavor checks the stored body with the image-refusal diagnostics. A match, such as Venice's "Image
content is not supported by this model", shows `error.provider.opencodeUnreadableContent` and starts a
new session (#18983). No row, no body, or a body that matches nothing keeps
`error.provider.opencodeSessionRejected`.

OpenCode 2.3.0 also sends each HTTP 401 and 403 of a provider as this `-32000`, with no status, also
when a firewall blocks a VPN address (#10166). The client's `providerKeyStored` option then reads
OpenCode's own store (`hasOpenCodeProviderKey` in `opencode-usage.ts`): an active `credential` row
of OpenCode 2, an `auth.json` entry, or `OPENCODE_AUTH_CONTENT`. It also reads the user's OpenCode
config files (`openCodeUserConfigSecrets` in `opencode-agent-defaults.ts`): `config.json`,
`opencode.json` and `opencode.jsonc` in the global config folders, `OPENCODE_CONFIG`, and
`opencode.json(c)` and `.opencode/opencode.json(c)` from the agent folder up to the folder that holds
`.git`. An `apiKey`, `authToken`, `accessToken` or `gatewayApiKey` in `provider.<id>.options`
(OpenCode 1) or `providers.<id>.settings` (OpenCode 2) is a key when it is not empty after OpenBot
replaces its `{env:…}` and `{file:…}` references, as OpenCode does. A reference to an unset variable
or a missing file is no key (#32530). Each provider entry is decoded alone, so one bad entry does not
hide the others. OpenBot does not read the user's `OPENCODE_CONFIG_CONTENT`: it replaces that variable
for OpenCode. A key only in an environment variable is not found, so the text stays
`error.provider.opencodeAuthRequired`.

With a key for the provider, the flavor shows the provider's message from the stored row:
`error.provider.opencodeProviderRefusedReason`. The rules for the reason of a custom provider below
apply: one line, under the 300 characters of the chat, and no web page or raw JSON. One word, such as
`Forbidden`, is no reason, as for OpenCode Go. With no such reason, a 401 shows `error.provider.opencodeProviderKeyRefused`, and other statuses show
`error.provider.opencodeProviderRefused`: the provider refused the request, and a VPN, a proxy or a
blocked country can be the cause.

`providerRefusal` replaces these values in the message with `[redacted]`: each option of a
provider in the config with a secret name (such as `apiKey` or `secretAccessKey`) and its secret
headers (`isSecretHeader`), with their resolved references and also without an auth scheme such as
`Bearer`, the keys and tokens in `auth.json` (or `OPENCODE_AUTH_CONTENT`) and in
the active `credential` rows, and the values of the `*_API_KEY` and `*_TOKEN` variables of the agent.
Then the client's redaction masks the known key formats.

For a custom provider with a saved key or secret header, OpenBot also shows the provider's message from
that row (`error.provider.customEndpointRefusalReason`, #9172), for example a rate limit or a blocked
region. The message goes through the client's redaction, onto one line, and is cut so that the whole
text stays under the 300 characters of the chat in every language. No message, a web page, raw JSON,
or a message that `@openbot/user-errors` replaces with its own text keeps
`error.provider.customEndpointAccessRefused`.

For a rate limit, a billing refusal, an unavailable model or a provider failure, OpenBot adds its own
advice before the provider's reason. When both do not fit in the 300 characters of the chat in every
language, the chat shows only the reason, up to 300 characters, because the remedy is often at its
end (#38671). `REFUSAL_REASON_ROOM` holds the room that the longest translation of each advice
leaves: change it when a translation gets longer. The advice stays, with the reason cut at 200
characters, for a web page, raw JSON or a reason that `@openbot/user-errors` replaces with its own
text. The error notification keeps the text with the advice in `message`, and gives the text for the
chat in `shownMessage` (`shownFailure` of the flavor). OpenBot reads `message` to find the failure
cause, an empty account, a reset time and a refused chat, so never decide on `shownMessage`.

OpenCode 2.4.5 fails a turn with `errorName: "output-limit"` after three replies end with
`finish: "length"` (#35035). A local server such as vLLM also ends a reply with `length` when the
prompt fills the whole context window, and OpenCode sends no `usage_update` for a failed turn. The
client's `truncatedReplyTokens` option reads the newest `assistant` row of the session read-only
(`readOpenCodeTruncatedReplyTokens` in `opencode-usage.ts`). When that row has `finish: "length"`, its
tokens are the context use of the failed request. The window is the endpoint's context window, or
the `size` of the last `usage_update` while the model is the same. When fewer than 512 tokens, or 2% of the window,
are left, the chat shows `error.provider.opencodeContextFull`, which says to compact the context or
start a new chat. No row, no window, or more room keeps the output-limit text, which for a custom
endpoint asks for a larger Max output.

In OpenCode 2, a `credential` row for `opencode-go` wins over the config key, also an inactive row
(OpenCode issue anomalyco/opencode#58394). OpenCode finds that row by the provider's `integrationID`.
So with a saved key or an account key, OpenBot adds the plugin folder `opencode/openbot-go-key` of
`provider-state` to `plugins` in `OPENCODE_CONFIG_CONTENT` (`opencode-go-key-plugin.ts`, #22487). The
plugin gives `opencode-go` an `integrationID` that has no row, so OpenCode uses the config key. The
plugin has no key in it, and OpenBot does not change OpenCode's own row: an OpenCode in a terminal
keeps its key, and that key works in OpenBot again after the user removes the saved key. OpenCode 1
has no such row and gets no plugin. A custom provider with the ID `opencode-go` gets none either.

Some endpoints count the thinking inside the output limit and refuse a limit that is not larger than
their thinking budget: HTTP 400, `max_completion_tokens [32000] must be greater than thinking_budget
[32768]` (#43571). OpenCode sends 32,000 for a model with no output limit, and OpenBot gives it at most
16,384 for a model with only a context window. The plugin folder `opencode/openbot-thinking-limit` of
`provider-state` (`opencode-thinking-limit-plugin.ts`) handles only this refusal. Its `http.response` hook
gives OpenCode status 503, so OpenCode sends the request again with its own timeouts, proxy and Stop, and
the `retry` hook sets the wait to 0. The `http.request` hook then leaves the limit out for that model until
OpenCode restarts. OpenCode names the limit `max_tokens` for some addresses, such as Cloudflare AI
Gateway, so the hook removes each name of the limit. It changes the HTTP request and not the options of the session, because OpenCode sends
the same prepared request again for a compaction. The two HTTP hooks are registered only for a provider
with a model that has no saved limit:

- `savedLimits` in the plugin options says for each model of a custom endpoint if the user saved a Max
  output. A saved Max output always stays.
- For a model of the user's own OpenCode configuration, a limit of 32,000 counts as not saved, because
  OpenCode reports its default as a limit.
- When the endpoint refuses the request without a limit because it needs one, the plugin gives the first
  refusal back and forgets the model. Each other refusal stays as it is.

`openCodeRetryUpdate` hides the retry notice of this refusal. When the refusal stays, the chat shows
`error.provider.customEndpointThinkingLimit`, or `error.provider.opencodeThinkingLimit` for a model that
is not from a custom endpoint of OpenBot. OpenCode 1 gets no plugin.

When the user is signed in to an OpenCode account (a `credential` row for `opencode`), OpenCode takes
the `opencode-go` provider from that account and ties it to the sign-in with `sourceConnection`. It
hides a provider whose `sourceConnection` is not the active connection of its `integrationID`. So the
plugin does not only change the `integrationID`: it adds the provider again with the same data and
models and with no `sourceConnection`, and without the `x-org-id` header of the account, which names
the workspace of the sign-in and not that of the saved key (#37284).
`scripts/opencode-saved-go-key-e2e.ts` drives a real OpenCode (`OPENBOT_REAL_OPENCODE_PATH`), checked
with 2.2.5, 2.4.5 and 2.6.7.

With an account sign-in, OpenCode 2 reads the `opencode-go` provider from `/api/v2/config` of the account
service. Each try has a limit of 5 s, and it stops after 4 tries, about 27 s. The result is only in the
memory of that process, and a failure stays for 5 minutes. So on a slow connection, an agent with its
own process (no GitHub access, Workspace only) lost the Go models that the shared process had (#43459,
OpenCode 2.6.7). With no saved key, OpenBot adds the plugin `openbot-account-models`
(`opencode-account-models-plugin.ts`):

- After a load from the account, it saves the provider and its models in `saved-models.json`, next to
  the plugin. The file has no key. A confined process cannot write it.
- All agents share the file, but OpenCode mixes the `opencode.json` of the agent's folder into the
  provider first. So the plugin does not save in a folder that has its own OpenCode settings, also in a
  parent folder below the home folder. Without this rule, the Go address of one project got the
  requests of all agents. In a folder whose settings have their own `opencode-go` provider entry, it
  adds nothing. OpenCode applies `disabled_providers` and rules after the plugin, so they still hold.
- When the account's provider is missing, it adds the saved one with its `sourceConnection`. It does so
  only for the same sign-in, account server and workspace, and not when OpenCode reports that the
  sign-in needs the user.
- OpenCode renews an account sign-in 5 minutes before it ends. When that renewal fails, OpenCode gives a
  folder that it opens then no Go models, and reads the account again only after 5 to 6 minutes
  (#44537, OpenCode 2.6.7 and 2.7.0). So when the sign-in does not renew within 5 s, the plugin uses the
  saved provider for the same connection ID. It asks for the sign-in again every 15 s, 20 times at most,
  and then compares the account server and workspace and asks the account for Go as usual. The turn
  still needs the renewal: OpenBot shows `error.provider.opencodeAccountRenewalFailed` when the saved
  error of the turn names the renewal, and `error.provider.opencodeAuthRequired` after a sign-out.
- Only the account's own answer deletes the file. A loaded list replaces the saved one. When it adds
  the saved provider, or when Go is missing or hidden after a load, the plugin asks the account
  itself with a limit of 60 s. An answer with no Go, a rule that blocks Go (`provider.use`,
  `integration.use`), or a refusal deletes the file and removes the provider.

The first message in such a process still waits for the 4 tries. When OpenCode keeps this list between
processes, the plugin can go. `scripts/opencode-saved-go-key-e2e.ts` covers it.

A provider with `discovery` in the user's own OpenCode config has the same gap (#45543, OpenCode 2.7.0).
OpenCode reads its model list in the background when a process starts. Until the list is there, and for
10 minutes after a failed read, it refuses the model in less than 0.3 s, so the wait for a loading model
does not apply. The message failed, and the second refusal moved the agent to another model. The plugin
`openbot-discovered-models` (`opencode-discovered-models-plugin.ts`) keeps the last list:

- It saves only models that a read gave and that stay for 2 s. It leaves out models that the config names
  and models that OpenCode knows itself. A `model.transform` sees the read list apart from the models that
  the plugin added, so an added model never counts as read, and each good read replaces the saved list.
- One file in its `saved` folder holds one list. The file name is a hash of the provider ID, address,
  `discovery` settings, sign-in and headers. So a project folder with its own address, or a changed key,
  does not get the list of another one. The file has no key and no headers.
- It adds models only to a provider that has `discovery` in the config of that folder now. It cannot add a
  provider, and OpenCode applies its rules after the plugin.
- When a list is still missing after 30 s, the plugin asks the endpoint itself one time. A refused key
  deletes the saved list, and an answer without a model removes that model. A failed request changes nothing.
  A LiteLLM key that can only chat gets a refusal for `/v1/model/info`. So for `litellm`, the plugin then
  asks for the plain `/models` list, as OpenCode does, before it takes the key as refused. It does not ask
  for a provider that sends the token of an OpenCode identity, because only OpenCode has that token.

The client for turns without tools (`createProfileClient`) loads the plugin too. Channel routing starts a new
process for each message, so it met the late list each time, while the lead answered in direct chat (#45763).

The first start of a new provider has no saved list and works as before. When OpenCode keeps this list
between processes, the plugin can go. `scripts/opencode-discovered-models-e2e.ts` covers it with a real
OpenCode (checked with 2.6.7 and 2.7.0).

When OpenBot cannot write the plugin, the client's `savedKeyShadowed` option reads the newest active
row read-only (`readOpenCodeStoredKey` in `opencode-usage.ts`). When that key differs from the saved
key, a refused turn shows `error.provider.opencodeOwnGoKeyRefused` (#15988). In all other cases a
refused saved key shows `error.provider.opencodeKeyRefused`.

OpenCode has no sign-in that OpenBot can run for each account, so an OpenCode account after the
first is one OpenCode Go key (`ProviderKeyAccountSupport` in `provider-drivers.ts`,
`accountSignIn: "key"` and `keyAccountsHavePlan: true` in the descriptor), as for Cursor.
`ProviderCredentialStore` keeps the key encrypted under `opencode:<account id>`, and
`checkOpenCodeGoKey` (`opencode-usage.ts`) sends it to the Go usage endpoint before the account is
added: 401 or 403 is a refused key, other errors are a failed check. The account environment holds the
key in `OPENBOT_OPENCODE_GO_KEY`, which the driver does not pass to the process: `openCodeGoKey` puts
it in the config (`provider["opencode-go"].options.apiKey`) instead of the saved key, and adds it to
`redactValues`. All accounts use the same OpenCode data folder, so a session stays the same when an
agent moves to another account. Unlike a Cursor key, an OpenCode Go key has a plan: the driver's
`readPlanUsage` reads the Go usage with the key, without a process, so a key account gets a usage
reading and is a member of the account pool. When an account reaches a Go limit, the pool moves the
agent to the next account. The `openbot-go-key` plugin makes each account key win over OpenCode's own
`credential` row too. A client
before this change shows these accounts but offers the browser sign-in to add one, which the host
refuses with `error.provider.accountNeedsKey`.

#### NUL characters in the text of a request

The output of `wsl.exe` and the files that PowerShell 5.1 writes with `>` are UTF-16, so they have NUL
characters when a CLI reads them as UTF-8. The CLI keeps them in its session and sends them with each
request, and a strict model provider refuses each of these requests with HTTP 400 (#37473,
anomalyco/opencode#58354). OpenBot removes the NUL characters from each request and does not change
the stored session, so a session that already has them works again:

- OpenCode 2: the plugin folder `opencode/openbot-nul-text` of `provider-state`
  (`opencode-nul-text-plugin.ts`) cleans the system prompt and the messages in the `context`,
  `compaction` and `generate` hooks. A stored user message is a class instance: the plugin keeps its
  prototype and replaces only `content`. OpenCode 1 has no such hooks and gets no plugin.
- Pi: the extension of `pi-nul-text.ts` cleans the payload in `before_provider_request`, which also sees
  compaction requests. The copy that prepares a compaction loads it too.
- Requests with no tools, such as the finish check: `toollessTurn` (`profile-generation.ts`) cleans the
  prompt for each provider, because the prompt can hold the results of tools.
- On Windows, OpenBot sets `WSL_UTF8=1` for all agent processes (`wsl-output-environment.ts`), so
  `wsl.exe` writes UTF-8. A value that the user set stays.

`scripts/opencode-saved-go-key-e2e.ts` and `scripts/pi-mcp-tool-call-e2e.ts` test this with the real CLIs.
OpenCode 2.0.0, 2.1.3, 2.4.5 and 2.6.7 were checked.

#### Turns of a background subagent or shell command

OpenCode 2.2.0 sends session updates only for the execution that a `session/prompt` starts. When a
background subagent ends, OpenCode answers its result in a turn of its own (a `synthetic` row with
`source: subagent` in its store), and no update of that turn reaches the client (#3406). A shell
command that runs in the background does the same when it ends (#7713). The flag
`unsentBackgroundTurns` of `OPENCODE_ACP_FLAVOR` turns on the recovery in `acp-client.ts`:

- A tool call that ends with `rawOutput.metadata.status` "running" and a `sessionID` (a subagent)
  or a `shellID` (a shell command, OpenCode 2.2.7) started a background task. OpenBot then watches the session for 30 minutes, and longer while it changes.
  The idle pool does not close a watched session, because a closed one never reports the result.
- Every 2 seconds, when no prompt runs or opens, OpenBot reads `session/list`. When the session's
  `updatedAt` changes, it sends `session/load` with the session's own MCP servers, and collects the
  replay apart from live updates until the load answers, also after the request time limit. A
  prompt waits for the load meanwhile. A failed load is tried again at the next poll.
- The client keeps the ACP `messageId` of each message with text and the ID of each tool call that
  the chat showed. The replay's entries after the last shown one, the updates of the tool calls
  that are still open, and the added text of the message that the turn shows last go through the
  live update path in a turn with `unprompted: true`. OpenCode stores a message when it starts and
  its text when the step ends, so a replay can find it empty first. As for Claude
  (#1904), no delivery attaches to that turn, and a message sent meanwhile fails with
  `ProviderTurnActiveError` and waits in the queue.
- OpenBot ends that turn when the session sends nothing new for 15 seconds and no tool call is open.
  OpenCode sends nothing while the model prepares its reply, and also nothing when a turn of its own
  ends or fails. So before OpenBot ends a turn that has no reply text yet, it asks OpenCode whether
  the turn still runs (`AcpFlavor.steeringTellsRunningTurn`, `acpSessionRunsTurn`): it sends
  `_session/steering` with a picture that has no data. OpenCode 2.4.0 and later answers
  `promptRequired` when no turn runs. When a turn runs, it refuses the picture and adds nothing to the
  chat. The answer that no turn runs can come just before the last text of the turn, so OpenBot ends
  the turn only at the second such answer, 2 seconds later. While the turn runs, OpenBot waits up to the stall limit of a prompted turn, so a slow first
  token does not end the turn with the "did some steps but did not answer" notice (#35378). It also
  stops the wait when the model's custom endpoint accepts no connection. Each other answer, such as
  from an earlier version, counts as no running turn. Time that the computer sleeps does not count.
  While a tool call is open, the turn uses the open-step limit of a prompted turn
  (`AcpFlavor.openToolStallMs`, 30 minutes for OpenCode). At that limit OpenBot sends
  `session/cancel` and ends the turn as failed ("stopped responding"), and the open tool calls end as
  failed. Thus a stuck step does not show as completed work (#34872). In OpenCode, a running command
  has no limit, in a prompted turn also (`AcpFlavor.runsCommand`): OpenCode sends no update while a
  command prints, so a silent command and a working one look the same (#30073). This applies only
  while each open step is a started shell command, or an `execute` script that calls `tools.shell`.
  A turn that OpenBot reads with `session/load` keeps the limit: its command can wait for an approval
  that never comes (#28866).
  The user can stop it. Each other step, such as an app call, keeps the limit. A flavor with no open-step
  limit, or a turn with an OpenBot tool call in progress, still ends as completed after the stall
  limit. A step that writes for longer can split one turn in two; nothing is lost. A stop cancels the turn and marks its open tool calls as stopped. For 30 seconds
  after any turn that does not complete, a replay marks new entries as shown and does not show
  them, because OpenCode can go on with a stopped turn (#2858).

OpenCode sends these turns itself since 2.4.0 for a background subagent or shell command, and since
2.6.7 for each other job (`backgroundTurnsSentSince` of `OPENCODE_ACP_FLAVOR`). For these versions
OpenBot does not read `session/list` or send `session/load` during the watch. A load ends the
listener in OpenCode that also sends the approval requests of these turns. After a load, the next
shell or edit call of the turn waited for an approval that never came, and the next message waited
behind it (#28866). Instead:

- The first live update with a new message or tool call ID opens the turn with `unprompted: true`.
- The approval requests of the turn come to OpenBot as in a prompted turn.
- `session/cancel` does not stop a turn that OpenCode started, but `session/close` does. A stop of such
  a turn sends both, then `session/resume` for the same chat, in at most 10 seconds. If that fails,
  the next message opens the session again. Background shell commands of the session go on.
- A close also ends the approval requests of the subagents, so a running subagent waited without end at
  its next command (#44848). Thus a stop first asks with `_session/steering` whether the agent runs a
  turn. The answer can come before the last text of a turn, so OpenBot asks again after 250 ms. If only
  subagents still work, for example after `routine_no_update`, there is nothing to stop: OpenBot ends
  the turn in the chat, does not close the session, and shows the later report of the subagents. If the
  agent works, or if OpenCode gives no clear answer in 2 seconds, OpenBot closes the sessions of the
  running subagents before its own, the nested ones first, and shows them as stopped. It does the same
  when the user stops the agent while an approval card of a subagent is open: the refused command would
  end the subagent, and its report would start the agent again directly after the stop. The agent must
  start a new subagent for the rest of the work: a stopped subagent that it continues with the old
  `sessionID` still waits at its first command (#43609).
- A resume also ends the listener, until the next prompt. Until that prompt completes, OpenBot uses
  the poll again, so the chat shows the turn of a later job. Before 2.6.7, OpenCode does not follow
  the earlier jobs after a resume, so the poll stays until the watch ends.
- In the 30 seconds after a turn that does not complete, OpenBot hides new entries and refuses the
  approvals of their tool calls (`stoppedEntries`). The window ends when the next prompt completes.
  There is no window after a stop while only subagents work: their report can come at any time.

An earlier version, or a job that the version does not send, still uses the poll and the load.

The watch is in memory. A background task that ends while OpenBot is closed, or after OpenBot
loaded the session again, shows only in OpenCode's own store.

Kimi Code sends these turns itself with a message ID since 2.11.0 (`backgroundTurnsSentSince` of
`KIMI_ACP_FLAVOR` and of the custom `kimi` agent), so OpenBot uses the live updates. The replay cannot be
used for these versions: live text has the ID `msg_<turn>_<step>` and replayed text has
`replay_msg_<n>`, so each reply showed two times (#41850). An earlier version sends no message ID and
keeps the poll, which compares the text. A stop with `session/close` also ends the other background
commands of a Kimi session. Kimi reports them to the model as `task.killed` with the next message.

#### Model retries and the stall limit

OpenCode 2.2.7 waits 300 s for a model's response headers (`headerTimeout`; 30 minutes for a custom
endpoint), the same time as OpenBot's stall limit, and then sends the request again, up to three
times for a timeout. It reports each retry as a `session_info_update` with
`_meta["opencode/retry"]`, and a failed retried attempt as the same key with null. OpenBot ended
the turn as stalled at the moment when the retry started (#9941). `modelRetryUpdate` of
`OPENCODE_ACP_FLAVOR` makes OpenBot wait 1.2 times the limit, so the retry notice comes first. Only
the first timeout retry notice after other output or a steer counts as activity: a model that also
does not answer the retry fails the turn after about 11 minutes, with the stall message, and not
after all four attempts with OpenCode's raw error text. A retry after a rate limit, a provider
failure or a lost network comes sooner, and each of its notices keeps the turn open as before.

OpenCode 2.4.4 and later wait 600 s, not 300 s, for the headers of a model whose catalog family
starts with `gemini` or `deepseek`: Gemini can think for minutes before a large tool call, and
DeepSeek keeps a queued request open for up to 10 minutes. With the plain limit, OpenBot ended these
turns at 360 s, before OpenCode could retry (#31317). `modelStallFactor` of `OPENCODE_ACP_FLAVOR`
doubles the limit for a model whose ID has a `/` part that starts with one of these names (an ID can
end in an effort variant, such as `opencode/deepseek-v4.1-flash/high`), so the
first retry notice again comes first: about 12 minutes, or about 22 minutes when the retry also gets
no answer. The rule reads the model ID, not OpenCode's catalog family, so a model that OpenCode
counts in one of these families under another name keeps the plain limit. A custom endpoint keeps its
own 30-minute limit. The longer limit holds for the whole turn, also after the first token. OpenCode
waits 15 minutes between streamed chunks, so OpenBot still ends a stream that stops for longer than
about 12 minutes.

A provider failure, such as the 502 or 504 of an overloaded endpoint, gets 10 attempts in about 90 s.
`retryUpdate` of `OPENCODE_ACP_FLAVOR` shows each retry after a provider failure (`provider.internal`),
a timeout, a lost connection or a rate limit (`provider.rate-limit`) as the turn's status, with the
attempt number: OpenCode does not say how many attempts it makes. A rate limit can make OpenCode wait
for the provider's retry-after time, up to 15 minutes for each attempt, so without this status the chat
showed only that it waited (#22155). The first output after it replaces the status. When OpenCode gives up, a
`provider.internal` error shows `error.provider.opencodeProviderFailed`, also when its text matches
no OpenCode 1 pattern (#10129). A custom endpoint that answers with an HTTP error shows the same text
when the error body has a network error of its upstream, such as `ENOTFOUND`. A request that got no answer
(`provider.transport`) still says that OpenBot cannot reach the endpoint (#35775).

At each rate-limit retry the ACP client also sends `openbot/rateLimitRetry`. When an Automatic backup
model or a pooled account can take the turn, `TurnLifecycle` stops the OpenCode turn and moves its
message to the backup with cause `rate_limit`, as it does for a Codex model at capacity (#21402).
Before, the backup took over only after OpenCode's last attempt. With no backup that can take it,
OpenCode keeps its retries, and the stall limit counts from the next try that OpenCode announces
(`nextRetryAt`), so a long rate-limit wait does not end the turn as stalled.

#### Text of two steps

OpenCode 2.2.0 gives the message of each step its own ACP `messageId`. With `messagePerId`, text of a
new `messageId` with no tool call before it starts a new paragraph of the same answer, so the text
of two steps does not show as one line. As for every ACP agent, text before a tool call is
commentary, which the chat folds into the turn's thinking.

Provider session IDs remain in `projection_provider_sessions`; migration 17 adds OpenCode while
preserving turn links. Provider switches keep the same agent, workspace, and local thread.
Migrations 17, 22, 23, 24 and 26 widen the table's provider `CHECK`. Migration 28 removes it, so a
new provider needs no table rebuild. `ProviderSessions.bindProviderSession` and the thread replay
accept only `AGENT_PROVIDERS` and reject other values before they write an event or a row.

### Gemini

The Gemini provider (id `antigravity`) starts the `acp` command of Google's Antigravity CLI
(`antigravity`, from GitHub `google-antigravity/antigravity-cli`). Google's license does not allow
redistribution, so the runtime manager downloads the archive on the user's computer. Each archive
holds only the program, which `nativeProviderRuntime` stages as `bin/antigravity`. The CLI prints its
version with `--version`. OpenBot never searches `PATH`, because the Antigravity editor installs an
`antigravity` command that is not this CLI. Up to 1.4.5 the provider ran the ACP server
`agy_acp_server` from the ACP registry; an install of it is not used (`legacyExecutableNames`), and
`antigravityTakesStateFolders` (1.5.3 and later) gates the accounts after the first.

The CLI drops each `resource_link` item and the `structuredContent` of an MCP tool result. An app tool
that answers only with a file link, or with a status line beside its data, then gives the model no link
and no data (links checked with 1.5.19 and 1.6.4, #18884; data checked with 1.6.4, #18698). For
Antigravity agents, the sign-in proxy (`resultsAsText`) and the stdio relay (`mcpResultsAsText` in the
flavor) send both as text, with the JSON that `openbot.tool_call` gives
(`src/backend/mcp-result-text.ts`). The data goes in one more text item, and only when the text of the
result does not have it already: the same fields as JSON, or the bare value that the MCP SDKs send for
`{ "result": value }`. Computer Use is left out, because its driver relay adds its own shorter copy.
The model still loses the links and the data of an HTTP server with no sign-in or with its own
`Authorization` header, of the GitHub connector, of a stdio server of a **Workspace only** agent, and
of a JSON answer over 1 MB (`JSON_REWRITE_LIMIT`); `openbot.tool_call` gives them where it can run the
tool. `bun run test:mcp-resource-links --agy=<path>` checks this with a real CLI. Remove the change when
the CLI passes both on.

For each `session/list`, the CLI opens every saved chat file at the same time, also the files of other
folders. With thousands of chats it passes the thread limit of a process and stops
(`pthread_create failed`), so the reply is lost (checked with 1.6.1 and 1.6.4, #43738). OpenBot thus
does not send `session/list` to watch a Gemini chat:

- To see if a chat changed, `readAntigravityLastStep` reads the number of the last step in
  `conversations/<id>.db`. The CLI changes the `updatedAt` of a chat when it adds a step. After a read error,
  the next check reads the file again. Only when the file has another format, OpenBot sends `session/list` as before.
- `conversation_summaries.db` is not used for this: it is up to 1 second late, and with 1.6.1 a row
  can have the year 0001.
- To see if a silent process still answers, OpenBot sends `session/resume` for a chat that does not
  exist. The CLI refuses it at once, and this does not change a reply in progress.

The 1.5 CLI offers its Claude and GPT models to every client, so the flavor sends OpenBot's own
`clientInfo`. (1.4 offered them only to a client named `zed`.)

The CLI lists the plan's models best first, and the catalog keeps that order (`ownOrder`): an Ultra
plan on 1.5.5 lists Gemini 4 Argon, Gemini 3.8 Flash, Claude Opus 5.5, Claude Sonnet 5.5 and GPT-OSS
120B, a free plan Gemini 3.8 Flash first. The provider has no `defaultProviderModel`, so a new agent
runs the first one. A version sort puts Claude Opus 5.5 ahead of Gemini 4 Argon, and before
`modelVersion` skipped parameter counts, "GPT-OSS 120B" read as version 120 and came first. Google
lists Gemini 4 Carbon for a Google sign-in on a plan that has it (seen in #7913); CLI 1.5.5 also
added it for an Application Default Credentials sign-in (`AGY_ADC_AUTH`), which OpenBot does not use.
A saved Gemini API key lists the key's models: Gemini 4 Argon, the Flash models and Gemini 3.1 Pro,
with no Carbon, Claude or GPT. The key comes before the own Google sign-in, so an agent on Carbon
moves to another model (`moveAgentsOffUnlistedModels`), and the own account's row says that the key
is used in its place. Its Reconnect and Disconnect are hidden then, because the key would still serve
the turns.

The CLI starts the MCP servers of the user's own `mcp_config.json` in the folder of its process, not in the
folder of the session. OpenBot itself runs in `/` when macOS starts it, and a server such as Firebase then
searched the whole disk (#40499). So `antigravityProcessFolder` starts the process of a chat in the agent's
folder. The shared process, private prompts, the browser sign-in and the sign-out start in `discoveryFolder`,
and so does a chat whose folder does not exist.

#### One process for the Gemini chats

Each Gemini chat has its own process. v0.98.0 shared one process by default, and reopened chats lost OpenBot's tools
(#46393). In one process, the CLI keeps the name of an MCP server only for the first chat. A later or reopened chat has
a new token, so the CLI names its server `openbot_<hash>` (checked with 1.6.1, 1.6.5 and 1.6.6). The instructions and
the earlier calls of the chat still say `openbot`, and the CLI refuses the call with "tool tool_call is not enabled for
server openbot". `callsBridgeTool` also knows only the name `openbot`. Do not share by default again before the names
stay the same, also for the user's MCP servers and for chats with different tool lists.

`OPENBOT_GEMINI_SHARED_PROCESS=1` in the Environment section of the Gemini page turns the shared process on, with this
fault. On macOS and Linux with CLI 1.6.1 or later, the chats of one Gemini client then share its main process
(`antigravitySharesProcess`, `sharesSessionProcess`). Each account and each agent with an own process has its own
client, so they do not share with others. Up to 1.4.4, the CLI kept about 100 MB for each closed chat, so each chat
had its own process (#3944). With 1.6.5 on Linux, 15 idle chats use about 310 MB in one process and 1,890 MB in 16
processes. 15 chats that work at the same time use 395 MB and 2,350 MB. A turn then starts about 10 ms later, and the
answer streams at the same speed. Windows was not measured and always has one process for each chat.

- While the CLI connects a chat to its MCP servers, it starts no turn in the other chats, for up to 10 s when a server
  does not answer. A turn that already runs continues. So a chat shares only when each of its MCP servers connected in
  less than 1 s before (`#noteMcpStart`). A new or slow server gives the chat its own process.
- The CLI keeps an MCP server that it started until its process ends. So a chat with a server in the user's
  `mcp_config.json`, or with a stdio server that OpenBot does not relay (**Workspace only**), has its own process.
- After a Stop, the next message closes the chat with `session/close` and opens it again in the same process. When the
  CLI does not close it in 5 s, OpenBot ends the process, because stopped work must not continue.
- The CLI keeps about 1 MB for each closed chat. After 200 closed chats, `outgrewProcess` lets `ProviderRuntime` stop
  the process when no Gemini turn runs. The next message starts a new one.
- A crash of the process ends the turns of all its chats.
- One log file then has the errors of all chats, with no chat ID. `antigravityLastPromptLog` gives a log only when one
  chat failed, so a chat never shows the error of another chat. OpenBot reads the last 256 KB, so a longer log counts
  as a log of more than one chat. It reads only the log of the process that the chat uses now (by PID), because a
  chat can move from the shared process to its own.
- When the process cannot refresh the sign-in because of the network, only the new chat fails and Gemini stays signed in.
  The process then starts again when no turn runs.
- A resume in the same process without an MCP server removes the server (checked with 1.6.1 and 1.6.5). CLI 1.5.4 and
  1.5.6 kept it (#7966), but they do not share a process.

`bun run test:antigravity-shared-process` checks this. Add `--agy=<path>` to check a real CLI too, with no sign-in.

The CLI ignores `GEMINI_HOME`. It takes its folders as flags: `--gemini-dir` as an absolute path
and `--app-data-dir` relative to the Gemini home (`antigravityArgv`). A relative `--gemini-dir` logs
`Failed to resolve GeminiDir ... must be an absolute path ... falling back to default`, and on
Windows no relative path reaches another drive. OpenBot passes the account's `GEMINI_HOME` (default `~/.gemini`) and
an app data folder (`src/backend/antigravity-app-data.ts`). An added account has its own `GEMINI_HOME` and
uses `antigravity-acp`, the folder that 1.4 used. The default account uses `openbot-acp` in `~/.gemini`. Other
tools that start `agy acp --app-data-dir antigravity-acp` use the Keychain in the shared folder, and the CLI
moves tokens between the Keychain and the token file of that folder, so OpenBot's default account was signed
out again and again (#23434). The first time a process resolves the Gemini CLI, which each start, sign-in and
status check does before it starts the CLI, `prepareOwnAntigravityAppData` copies
`~/.gemini/antigravity-acp` to `openbot-acp.copying-<pid>-<claim time>-<copy start time>` without `log` and `crashes`, and only files, folders
and links (Node `cp` refuses a socket or a pipe, so one would make each start fail the copy again), with a clone
where the file system has one. When the shared folder is itself a link, it copies the folder that the link
points to. Then it renames the copy to `openbot-acp`. The sessions and the sign-in come along, so chats resume
and the user stays signed in. Each process has its own staging folder, so two OpenBot processes on one home
do not mix their copies; a rename that finds `openbot-acp` already there uses it, and a staging folder of a
stopped process is taken over or removed. A failed copy is logged, and that process keeps the shared folder
until it ends, so its start command, sandbox and usage reader use one folder; the next process tries again.
A start waits at most 8 seconds for the copy (`COPY_WAIT_MS`), because the first provider start holds the
other providers and the 10-second shutdown step (#40578). When the wait ends, that process keeps the shared
folder and the copy continues in the background, but it does not become `openbot-acp` in that run: the CLI now
writes in the shared folder. The next process takes over the partial copy, removes what changed or went away,
copies only the rest, and then renames it. A file counts as unchanged when its size and time are equal and it
was last written before the partial copy began, so a file that the CLI wrote during the copy is always copied
again. The files at the top level, which include the sign-in, are copied last and removed from a copy that
waits for the next start. A failed copy also waits for the next start; a full disk removes it. The staging
folder of a running process shows that the process can use the shared folder, so another process does not
switch while it exists: a switch would hide the chats that the first process still writes there.
A process owns a staging folder only when it has the PID and started before the claim (`process-start-time.ts`),
because after a restart another program can have that PID. The claim time is when that process made or took over
the folder. The copy start time stays from the first process until the files are compared. For the name of
0.96.0 to 0.96.4, `openbot-acp.copying-<pid>`, the claim time is the change time of the folder. When the system does not give
the start time of the process, the owner counts as running.
The copy uses `fs.promises.cp`, so the main process stays responsive; callers that come during the copy wait
for the same copy, and the start command, sandbox and email reader only read the folder that it chose. The shared folder is not changed. With no shared folder, OpenBot makes an empty
`openbot-acp`. CLI 1.5.24 reads its token file and writes its sessions in `openbot-acp` (checked on Linux).
`scripts/antigravity-own-folder-e2e.ts` covers the copy, a new install, an added account, a slow copy that
the next start finishes, a second OpenBot process, and a failed copy. On macOS the CLI keeps the Google token in one Keychain
item (`gemini`/`antigravity`) that every account would share. With `WSL_DISTRO_NAME` set it keeps the
token in the file `antigravity-oauth-token` in the app data folder, so every Antigravity process gets
`WSL_DISTRO_NAME=OpenBot` (`ANTIGRAVITY_ENV`). The CLI gives the variable to its tools and MCP
servers too. T3 Code testers report that CLI 1.5.16 and later use the Keychain when the system has one,
unless `AGY_CLI_FORCE_FILE_TOKEN_STORAGE` is set (pingdotgg/t3code#41982). `ANTIGRAVITY_ENV` does not set
it: a sign-in that such a CLI kept in the Keychain is not in the file, so the account would have to
sign in again. Only the usage command below gets it, and an account with no token file has no reading. On Linux the CLI still opens the sign-in page with `xdg-open` (checked in Docker with
1.5.4). `SSH_CONNECTION` also selects the file, but then the CLI refuses a browser sign-in. A confined process also cannot write the Keychain (#2988).

Before each `run_command`, the CLI writes `bin/agentapi(.bat)` in its app data folder with the path of its own
program file, and refuses a path that contains `!`: `failed to format agentapi script: Shell Injection Detected`
(checked with 1.5.31, 1.6.1 and 1.6.4). The CLI is in the user folder, so on Windows a user name with `!` stopped
each command (#38880). `!` in the workspace or in `~/.gemini` does no harm. For such a path,
`prepareAntigravityLaunchPath` (`src/backend/antigravity-launch-path.ts`) makes a hard link to the program file in
`%ProgramData%\OpenBot-gemini-<pid>-<random>`, and the ACP clients start that link. The folder
(`src/backend/windows-link-folder.ts`) is made empty
in the user's home folder and then moved, because a move on one volume keeps the permissions of the home folder:
a folder made in `%ProgramData%` lets other users of the computer add files. It is a hard link and not a junction,
because a program that starts through a junction can see the target path (it does under Wine). When the link cannot be
made, for example with the home folder on another volume, OpenBot logs a warning and starts the normal path. The next
process removes the folders of stopped processes. A `.cmd` or `.bat` launcher in `OPENBOT_ANTIGRAVITY_PATH` keeps
its normal path.

1.4 kept the token in `acp_token.json`, which 1.5 does not read. Before each start,
`importAntigravityToken` (`src/backend/antigravity-token-import.ts`) copies the old refresh token into
a new `antigravity-oauth-token` once, with an expired access token that the CLI refreshes, and writes
the marker `openbot-token-imported`. An account whose `settings.json` names another sign-in method gets
no copy. The old file stays, and after a sign-out the marker stops a second copy.

When the CLI cannot open `settings.json`, it has no sign-in method and answers `authRequired`. A sign-in
succeeds but cannot save the method, so the next process is refused again (#6200). On that answer
OpenBot reads the file itself (`antigravitySettingsUnreadable`). Any failure except a missing file fails
the start with a message that names the action: remove and add the account again, or, for the own
sign-in, quit the other apps that use Gemini and open OpenBot again. The row is in error, not signed out,
and keeps that message after the start limit, because a refresh cannot repair it (`#startStoppedMessage`).

Sign in is an ACP `authenticate` call with `oauth-personal`, in a separate process
(`src/backend/acp-sign-in.ts`). The CLI writes no sign-in link; it runs `open` (macOS) or `xdg-open`
(Linux) from `PATH`. So the sign-in process gets a private folder first on `PATH` with an `open` and an
`xdg-open` script that write the link to a file. OpenBot accepts only an `accounts.google.com` OAuth
page, registers it as a secret, and opens it in the desktop browser or in the host's private tab. A
failed browser launch gives an actionable error; the OAuth link and browser error details are not
logged. On Windows the CLI runs `C:\Windows\System32\rundll32.exe url.dll,FileProtocolHandler` by its
absolute path, so a folder on `PATH` cannot catch the link. There OpenBot makes no opener folder
(`googleSignInByOpenBot`): the page opens from the CLI itself. A remote host cannot relay it, as
with 1.4.5 (#4521), so OpenBot refuses a sign-in from another device before the process starts, and
a Reconnect does not sign the account out. A relayed sign-in from the desktop app that runs a server
on this computer is not from another device: its Team API session is a password session of the
owner, which only that app can open. The owner's other devices connect through Signal and stay
refused. The sign-in runs as a Connect on this computer, the CLI opens the page here, and the relay
ends with no page (#11677). The Windows test of 1.5.4 confirmed this. With 1.5.32 that page stays
black: it dials its WebSocket on its own port, and OpenBot cannot add `useWebSocket=false` to an
address it never sees. ACP sign-in opens it through `osappopen`, by the full path
`%SYSTEMROOT%\System32\rundll32.exe`, and refuses an SSH session (#32402). So on a Windows computer,
and when the platform is not known, the desktop app's Connect, Add account and Sign in again for
Gemini start Log in with code (`browserSignInOnThisComputer`), and the code entries that would repeat
them are hidden. The platform is not known when the `getAppInfo` request to the main process fails;
only a confirmed macOS or Linux opens the browser page (#34434). A valid
saved Google token answers `authenticate` with no browser page.
So a Reconnect of a connected Google sign-in, with no saved key, first calls ACP `logout`, which
`initialize` advertises in `agentCapabilities.auth.logout`. `logout` deletes `antigravity-oauth-token`
and `cache/acp-auth-state.json` only: it does not revoke the token at Google, and a copy of the old
refresh token still gets new access tokens. The Google page then opens. A Reconnect is
refused while a Gemini turn runs. When the sign-in stops after the logout answered, OpenBot stops the
old client and reports Gemini signed out; a failure keeps its own reason. A status probe must never
call `authenticate`. The serving client does not call it. OpenBot checks authentication through model
discovery (`session/new`), not the auth methods advertised by `initialize`. A session process
refreshes the token when its session opens. When Google refuses it, 1.5.4 answers `session/new` with
ACP's `authRequired` error and opens no browser; the flavor's `authRequiredSignsOut` then reports the
sign-out. Runtime installation alone does not confirm authentication.
A session process that already runs keeps its access token, so it still answers while each new process
refuses. A process that refused never recovers. OpenBot closes an idle session after 15 minutes, so a
routine run and also a chat message can need a new process. When a new process refuses, OpenBot reads
the log of that process (`sessionSignInRefusal`, by its process ID) before it asks the main connection
(#30384):

- `token refresh failed: … "invalid_grant"`: Google ended the saved sign-in. Gemini reports the sign-out,
  also when the main connection still accepts it. Chat messages and routine runs wait for the sign-in.
- `token refresh failed due to network error`: Gemini stays signed in
  (`ProviderSignInUnreachableError`). The message tries again after 15, 30 and 60 s. A routine run then
  also waits 5, 15 and 30 minutes, with the same quick tries after each wait. The last failure shows
  `error.provider.geminiSignInCheckUnreachable`.
- No such line: the main connection decides. When it accepts the sign-in, only the refused process closes.

An agent that just moved back up to Gemini does not wait in these two cases. It goes back down to the
lower backup after the quick tries, or at once when Gemini needs a sign-in (`#leavesMoveUp`).

On Windows, Smart App Control or an antivirus program can refuse the program that Pi or a custom ACP
agent starts for one chat (`spawn UNKNOWN`, #17254). The provider itself runs, so this is not a failed
provider start. `WindowsBlockedStartError` names the block and keeps the raw error for the log. A routine
run waits 5, 15 and 30 minutes and tries again, but an agent that just moved back up from its backup model
goes back to the backup at once. A chat message or a teammate's request fails with
`error.provider.windowsBlockedStart`, and the note to the asking agent says that the failure can be
temporary. `UNKNOWN` is a general Windows code, so the text names only a possible cause.

A teammate's reply whose turn does not start fails, for any provider, but it keeps `unreadReply` in its
saved delivery (#37724). OpenBot tries it again after 1, 5 and 15 minutes. It goes back to the queue
only for the try, so a waiting reply does not block a new chat, a compaction, a provider change or a
delete. The next turn in that chat gives an unread reply to the agent one time (`unread-replies.ts`),
and then the tries stop. A new chat does not get it.

CLI 1.5.30, 1.5.32 and 1.6.2 write these lines. `scripts/antigravity-expired-token-e2e.ts` and
`scripts/antigravity-refused-sign-in-routine-e2e.ts` check the three cases, and
`scripts/backup-model-failover-e2e.ts` checks the move back down.

"Log in with code" (`acp --login`) succeeds before the CLI asks Google if the account can use Gemini. When
Google then refuses the account or cannot be reached, `session/new` succeeds with no models, and only the
log of that process has the reason, as `failed to get model config: ...` (seen with 1.6.2, #29760). So
after a second empty list at the start, `antigravityNoModels` reads that log and selects a fixed text. A
verification request wins, then another `PERMISSION_DENIED (code 403)`. The network text needs a network
failure in each such line. A 401, a 503, an unknown line or no line keeps `error.provider.geminiNoModels`.
No log text or link reaches the user. `authenticate` accepts a saved sign-in without a page, so Connect signs
out first when Google refuses the account. The user can then choose a different one. An account that needs
verification keeps its sign-in. Both texts stay after the start limit (`keepsStartReason`).

With the network text, the start fails with `ProviderUnreachableError`, and OpenBot starts Gemini again after
5, 10 and 20 s, as it does for ChatGPT. The text then says that OpenBot tries again. These failures do not count
toward the limit of 3 failed starts (#35704). After these quick retries, OpenBot starts Gemini or ChatGPT again
every 5 minutes until its service answers (`UNREACHABLE_RETRY_MS`, #39631). These background retries show no
error message and do not count as restart activity or as active work, so they do not delay an update of the
server. A start that times out during such a failure also gets the next retry.
`restartPending` does not include the wait for one, so OpenBot settles the answers that the lost process left
open. A message or a refresh starts the provider at once.
A start retry waits while a sign-in of that provider is open, so it does not end the sign-in.
`scripts/antigravity-start-e2e.ts` checks this, and that a refused account gets no retry.

A chat session has its own CLI process, so it can also open with no models while Gemini runs. One failed
`loadCodeAssist` is enough. The CLI does not ask Google again by itself and sends no late list (seen with 1.6.4,
#40401), so a wait in the same session does not help. `#openThreadUntilModels` opens the session again in a new
process (a custom Antigravity agent uses its shared process): at once, after 5 s and after 15 s more. A stop of
the provider ends the wait. When the log says that Google refuses the account, there is no retry and the message
fails with that text. The same script checks this.

All these texts except the network text mean that the account has no models
(`geminiAccountWithoutModels`), not that the CLI is bad (#19964). When Gemini has an added account, the
shared process then runs without the own sign-in, as after a Disconnect: the own account row is signed out
with the text, and agents on the added account work. An agent on the own account reads the models again at
each message, also while other agents use Gemini; their processes keep running. A sign-in of the own account
that fails or that the user cancels keeps the added accounts running (`#endOwnSignIn`). A CLI update keeps
the new version when the own account had no models before.

Only the two texts that name a refusal are final (`geminiRefusedAccount`). `error.provider.geminiNoModels`
can be a short failure at Google, such as a 503. So with that text a routine run tries again, a Restart keeps
a process that works, and an update of an account that worked goes back to the earlier version. With a
refusal, the update first starts the earlier version again and goes back to it, unless Google refuses the
account there too.
`scripts/antigravity-accounts-e2e.ts` checks these cases.

The CLI gives the same `authRequired` answer when it cannot reach Google, and its log then says
`token may still be valid` (seen with 1.5.19, #18655). So the driver sets `rechecksFirstSignInFailure`:
the first start that finds no sign-in, also at launch, runs the 5, 10 and 20 s rechecks that other
providers get only after an idle wake. A recheck that fires while a Gemini start still runs, such as the
shared launch start of all providers, waits for the same delay again and does not count. A start that works,
or a sign-out from OpenBot, resets this, so
a user who is really signed out gets one series and no more. A sign-in that the user starts and that
fails ends the series too, so a recheck does not replace the reason of the failure (#36017); a
cancelled sign-in keeps it.
On Ubuntu 24.04, install a desktop browser and `xdg-utils` before sign-in. The Google
callback uses `127.0.0.1` on the host, so complete sign-in in a desktop session on that same
VM. A browser on another computer cannot complete this loopback callback. A server with no
desktop signs Gemini in with the code sign-in below.
CLI 1.5.18 refuses the browser sign-in with "No browser is available here" when the OpenBot process
has no `DISPLAY` and no `WAYLAND_DISPLAY`, also when a browser is installed (#17940). Thus the local
desktop on Linux also offers "Log in with code" for Gemini (`localCodeSignIn: "paste"`), and the
code sign-in for an added account. While a browser sign-in runs, "Paste the address" replaces it.
On macOS, the "Paste the address" dialog of the own Gemini sign-in has the action "Log in with code"
(`codeSignInFromAddressPaste`, #17477). It ends the browser sign-in and starts the code sign-in in the
same dialog. The Gemini row on a Mac has no code sign-in. `pasteCodeSignInSupported` stays Linux only,
because the code sign-in of Claude needs the Linux `script` command.

After the Google login, the CLI checks and sets up the account. CLI 1.6.1 sends the Google tab back to
its local page without `useWebSocket=false`, so that tab is black, and OpenBot cannot change that
address. 1.6.2 keeps the parameter, and that tab then shows the welcome page after a failure. A good
sign-in still completes. When the setup fails, only the first tab shows the reason, and
the CLI holds the `authenticate` answer for 300 s, then says only "Sign-in timed out" (#36017). So
during a sign-in OpenBot reads the log files that this sign-in creates (`antigravitySignInLog`)
and acts on the last `[auth-login] attempt=N done` line with `outcome=error` or `outcome=success`. `failure_kind` gives a
refused (`ineligible`, `tos_violation`) or unverified account. For another failure, `error_stage` must be a step after the Google
login (`token_exchange`, `user_status`, `load_code_assist`, `onboard_user` or `validate`); `error_kind=net_error`
or `deadline_exceeded` (Google does not answer, seen with 1.5.32, 1.6.1 and 1.6.4) gives the network text. The CLI does not try such a step again. Back in the browser writes
`outcome=canceled`, and Cancel at Google writes `error_stage=callback`: both keep the sign-in open,
as does a line that OpenBot does not know. No log text reaches the user.

`outcome=success` means that the token file is saved. The CLI then reads the experiments list before it answers
`authenticate`, and holds the answer when Google does not answer `loadCodeAssist`, `fetchAvailableModels` or
`listExperiments` (checked with 1.5.30, 1.6.1, 1.6.3 and 1.6.6, #29998). So 15 s after OpenBot reads that line, it stops
the sign-in process and continues as after a good answer: the normal account check then decides the state.
A new session waits for the same list. When the check of a new account gets no answer before the long start limit, also
after a code sign-in, the account stays in the list with the error (`checkFailed`), and a later check connects it.

When Google refuses a new added account (`geminiRefusedSignIn`), its row stays, signed out, with the reason
(#30377). OpenBot empties the account's folder, so no saved sign-in is left. A later account check keeps the
reason, also after OpenBot starts again: the accounts file keeps it (`refusedSignIn`) until the account signs
in. The next refused new account updates that row and is not kept, so refused tries do not add more rows, and
an agent on that row keeps its account ID. The row does not count as an added account (`hasAddedAccounts`):
if it did, a start with no sign-in of the first account would skip its rechecks. Each other failure
and Cancel remove a new account, but a check with no answer does not. `scripts/antigravity-accounts-e2e.ts` checks these cases.

CLI 1.5.4 writes no `[auth-login]` line. When Google does not answer its token request, it says only
"Sign-in timed out", 30 to 60 s after the callback. It says the same after 300 s when the browser never
comes back. So an answer more than 15 s before the end of the 300 s gives the network text, and a later
one keeps the text of the CLI (#17477). A TLS timeout or a closed connection at
`oauth2.googleapis.com/token` gives the network text too (`googleTokenRequestUnreachable`), also in the
code sign-in, which sends the same request. When Google takes that request but never answers, the code
sign-in of 1.5.4, 1.5.32 and 1.6.1 ends 120 s after the paste with only `couldn't log in: context deadline
exceeded`; that line gives the network text too, but only after a paste. A wrong code keeps "The sign-in
did not finish".

The local Server settings > Providers screen offers Connect for both a managed runtime and an
external runtime. Gemini has no device-code flow, so a remote host signs it in on a page in its
own browser. A Linux host advertises `provider-host-sign-in-v1` (Team API v7 only). Connect sends
`start` to the host. The host runs the same sign-in as its own Connect, and opens the Google link
from the CLI in a private tab of its browser. The client polls `status`, shows that tab through
the live view (`browser-view`), and closes the dialog on the `result`. The Google callback goes to
`127.0.0.1` on the host, so the host's browser completes it. No route carries the link or a
credential, and every route requires an owner or admin. A host on another platform does not
advertise the capability; open OpenBot in the host's desktop session to connect it there.

A host on any platform also advertises the `antigravity-code-sign-in-v1` marker (Team API v10). It
adds nothing to the wire: it tells a client that the released providers-v8 `codeLoginStart` route
signs Gemini in with `agy acp --login` (`ANTIGRAVITY_CODE_SIGN_IN` in `provider-drivers.ts`) and
answers with the `paste` shape. The CLI prints the Google link and also runs `open` or `xdg-open` with
it, so each start would open a Google tab on the host (#16705). The code sign-in, also of an added
account, therefore gets `SSH_CONNECTION` (`ANTIGRAVITY_LINK_ONLY_ENV`): then 1.5.4 prints the link
only. The ACP `authenticate` sign-in does not get it, because the CLI then refuses a browser sign-in.
The user opens the link on any device and
pastes the code, or the URL of the page they land on, with the released `codeLoginSubmit`. This
works on a server with no desktop and on a Windows host. A host before this marker refuses Gemini on
that route, so the desktop with a joined server, the web client and mobile offer the code sign-in
only when the host advertises it. It signs in the default Gemini account of the host. A runtime status of "Runtime installed" means only that the files are
available; "Connected" requires a successful provider check. A known authentication or launch
error takes priority over runtime readiness.

#### External runtime

Set `OPENBOT_ANTIGRAVITY_PATH` to an Antigravity CLI executable, 1.5.3 or later, that the OpenBot host
user can run, and restart OpenBot. The variable names the executable, not the directory. OpenBot reads
the version with `--version`. An invalid override remains an error: OpenBot does not replace it with
the managed runtime. Managed updates do not change the explicit override.

The CLI runs confined; `antigravityStatePaths` gives it the app data folder, `artifacts` and
`config/projects` in the Gemini home, and protects its settings files. Migration 22 adds `antigravity`
to `projection_provider_sessions`.

The CLI keeps the token, `settings.json` (which names the sign-in method) and its conversations in the
app data folder. Its own log there (`log/`) contains the Google account email (`applyAuthResult`).
OpenBot does not read that folder into its log or a diagnostics export. In the 1.5.4 tests the CLI wrote
nothing to stderr. So Gemini can hold more than one account: each account after the first gets
`GEMINI_HOME` set to its own folder, which `antigravityArgv` passes as `--gemini-dir`, and
`antigravityStatePaths` confines its process to that folder. The sandbox cannot
create folders in a new account's home, so OpenBot makes them.
A plan can serve models that the first account's does not, so the account check also reads the account's own
`model/list` (`ModelCatalog.read`) after it marks the account connected (#5217). The account row carries as
`models` only the ones that the provider's catalogue does not list: the picker shows the catalogue on the
account's entry, with the models an admin turned off left out, and then these. `updateAgent` accepts a model
of the agent's account. A failed list keeps the last one. `provider-accounts-v1` does not carry it;
`provider-account-models-v1` does, so the web client, a joined desktop and mobile show these models for the account.
An added Claude account can also list fewer models than the catalogue, for example with a gateway of its own (#46630).
`accountListsComplete` marks a provider whose account lists are complete. `missingAccountModels` then gives the
catalogue's models that the account does not list, and the row carries them as `missingModels`: the pickers and the backup
models leave them out, `updateAgent` refuses a new choice of one, and an account pool uses an account that has the model.
An agent keeps a model that it has already. A list that was not read, a gateway list that is still awaited, and a
model that the catalogue got more than one minute after the account's last read hide nothing.
For a model that the catalogue also lists, the row carries the account's speeds as `modelSpeeds`
(`provider-account-speeds-v1` on a joined server), because a plan can have Ultrafast when the first
account's plan does not (#7775). The speed menu uses them for the agent's account, also in an account pool.
The account sign-in is the same ACP `authenticate` call as the first account's; a Reconnect calls
`logout` first. So a Reconnect refuses while an agent on the account runs a turn, and it stops the
account's idle agent processes, which keep the old token. A saved Gemini API key belongs to the
first account: an account process never gets `GEMINI_API_KEY`. The ACP server reports no email. The driver's `readAccount`
(`readAntigravityEmail`) reads `id_token_email` from the account's token file instead, so each row names its Google
account, and a second account with the same email is refused as already added. A token that OpenBot copied from the
1.4 server has an empty email, and the row then shows its label. With a saved key, the first account names no email. A joined server relays the account's sign-in to the
client's browser with `provider-account-relay-v2`. A host with only `provider-account-relay-v1`, which
names Codex and Claude only, signs the account in through the live view.

The ACP server reports no plan usage. The CLI's headless `/usage` command does, and Antigravity's
terms (clause 6, rewritten about 2026-11-30) permit the unmodified CLI in headless mode. So for CLI
1.5.16 and later (`antigravityReportsUsage`; T3 Code testers confirmed the command on 1.5.16, 1.5.18
and 1.5.20, and an older CLI may run it as a billed prompt) the driver's `readRateLimits`
(`src/backend/antigravity-usage.ts`) runs the CLI's read-only `agy usage --json` on CLI 1.5.22 and
later (`antigravityHasUsageCommand`). CLI 1.5.16 to 1.5.21 run
`agy -p /usage --output-format json --print-timeout 20s --log-file <private home>/agy-usage.log`. The
log file is not the null device: on Windows the CLI cannot make a folder for `\\.\nul`, so the read
gave no usage. A signed-out `agy usage` exits with "Please sign in", which is a sign-in prompt too. The command ignores
`GEMINI_HOME` and refuses `--gemini-dir`: it reads `$HOME/.gemini/antigravity-cli` (on Windows
`USERPROFILE`). So each run gets a new private home, and its `antigravity-cli/antigravity-oauth-token`
is a symbolic link (on Windows a hard link when a symbolic link is refused) to the account's own token
file. OpenBot does not read or copy the token; the CLI reads its own file. The run gets
`AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, `AGY_CLI_DISABLE_AUTO_UPDATE=true` and `SSH_CONNECTION`, so a
signed-out CLI prints a sign-in link and opens no browser, and none of the `AGY_*`, `GEMINI_*`,
`GOOGLE_*` and `SSH_*` variables of the app. A sign-in prompt on stdout or stderr stops the run at
once. A sign-in prompt, a timeout or an answer with no usage is a failed read, so the usage gate keeps
the last reading and waits before the next read. The log line names only the failure (`sign-in`,
`verify-account` or `other`) and the exit code, never the output: a verification answer holds a link
with a one-time token. When Google must verify the account ("Verify your account", "Verification
required", `VALIDATION_REQUIRED`), the account's usage is `readFailed` with
`readFailedReason: "accountVerification"`, in place of the last reading. The ring, the usage details
and the phone say that Google must verify the account, and `read_usage` gives it as `reason`. Another
"Eligibility check failed" answer (a lost connection, an account or a location that is not supported)
also stops the run after its line, but it is an `other` failure.
Another failed read that is not a sign-in prompt or a timeout shows `readFailed` only when the account
has no reading. A good reading, a sign-out and the removal of the account clear the failure. The
reason reaches joined clients with `usage-read-failed-reason-v1`; a peer without it gets only
`readFailed`. The
private home is deleted after the run. With no token file in the account's folder (a saved key, or a
sign-in that the CLI kept in the OS keyring) there is no reading.

The answer has groups of buckets with `id`, `window` (`5h` or `weekly`), `remaining_fraction` and
`reset_time`. A bucket ID `gemini-*` goes to the Gemini group (model word `gemini`), `gemini-argon-*`
and `gemini-carbon-*` to their own groups, and `3p-*` to the Claude and GPT group (`claude`, `gpt`), so
`usageQuotaForModel` finds the pool of an agent's model. The 5-hour bucket is the primary window and
the weekly one the secondary. A disabled bucket is left out. A reset before 2000 (Google sends
1970-01-01 for a full pool) and the rolling reset of an untouched bucket are not shown. A reading is
kept for 60 s for each token file, its inode and its change time, so a new sign-in reads again, and
a window that resets in that time reads again too. If an answer has `num_turns` above 0 or a `conversation_id`, the CLI
ran `/usage` as a billed prompt: OpenBot stops reading usage with that executable until it restarts.
`scripts/antigravity-usage-e2e.ts` checks these cases with a fake CLI.

An idle account, and an idle default provider, start no agent process to read their usage
(`usageLeavesSession`): they keep the reading of their last process until a window of it resets. Then
`readIdleUsage` runs only the usage command, with the usage gate's pacing, so the ring stays. When a read
fails, the host does not show a kept reading with a window that reset after that reading was taken. A Gemini account is never in an account pool
(`poolsProviderAccounts`): Google's forum answer says that it can suspend accounts that a tool
switches automatically. `ProviderAccounts.pool` ignores a Gemini pool that an older version saved,
and `setPool` refuses to turn one on (`error.provider.accountPoolUnsupported`) but turns one off.
The settings page and mobile offer the switch for Gemini only while a host reports such a pool (a host
before this change), so the user can turn it off there.

OpenBot does not call Google's internal Code Assist API (`cloudcode-pa`, `daily-cloudcode-pa`,
`v1internal`) for the quota or for an account verification link: the terms forbid other software to
use the Antigravity credentials directly, and Google can flag an account that calls its internal API.
The verification link comes only from the answer text or the CLI's own log (`antigravityAccountLink`).
The main chat gets it in the `error` event, and a thread in `errorLink` of its task.
The token file is read only for the account's email (`readAntigravityEmail`).
A saved Gemini API key comes before the Google sign-in, so the provider
status sets `apiKeyInUse`, and the API key section of the Gemini provider page says that the key,
not the plan, serves the turns.
A rate limit or quota refusal on the saved key says that the key reached it and that removing the
key gives back the plan (`savedKeyLimitMessage`, `geminiSavedKeyLimitFailure`). A quota of 0 for the
model, such as a free-tier key on Gemini 4 Argon (`limit: 0`), does not say to wait (#9517).

A limit failure stays a turn error, because Gemini has no usage reading to explain it. `GEMINI_REQUEST_FAILURES` in
`src/backend/acp-flavor-antigravity.ts` names a rate limit or quota, an unavailable model, and a
service failure from Google's status text. Antigravity does not document these texts.

Antigravity reports a spent per-user quota as answer text, `Usage Limit Reached` and Google's
reset time; 1.5 puts `⚠ ` before it. A failed MCP server gets the same prefix. The flavor shows it with `error.provider.antigravityQuotaReached`, not the rate-limit
text, because the quota resets in days. The server names no bucket, so the message says that the
limit can be for one model and that the plan's usage page can still show room.

When Google locks a group of models on the plan, the text is "Individual quota reached" or
"Third-party quota reached", followed by "Resets in" and a time (`GOOGLE_TIMED_QUOTA` in
`src/backend/agent/provider-diagnostics.ts`). This lock is not a turn error: `isPlanLimitDiagnostic`
accepts it, so the turn gets a plan-limit hold until the reset time from the text
(`providerResetDelayMs`). The agent moves to its backup model, or the usage-limit card shows the reset
time and keeps the message queued. The flavor shows it with `error.provider.antigravityQuotaLocked`,
which does not tell the user to choose another Gemini model, because the lock can cover it too
(#18869).

A custom ACP agent can run the same CLI, in any version and behind a wrapper with any name. Thus
`customReportedFailure` in `src/backend/acp-flavor.ts` ends its turn as a usage limit when the whole
reply is one of these notices. A reply that has other text stays a reply (#16928).

Antigravity 1.3.0 to 1.4.5 send ACP `usage_update` after each model step: `used` is the size of
the last model call, and `size` is the model's context window. The adapter turns it into
`thread/tokenUsage/updated`, also after a turn that OpenBot already ended. The update has no
category breakdown. The 1.5.4 CLI sends no `usage_update` (checked on macOS and Windows), so a
Gemini agent shows no context reading until the CLI sends it again.

Antigravity 1.4.3 also returns `usage` from `session/prompt`: the tokens of that prompt only, measured
from the session's total at the turn's start. A restored session starts from its saved total.
`src/backend/agent/usage-collection.ts` books each prompt result as its own counter (`promptId`, because
a delivery that runs again keeps its turn ID). Since 1.5, `outputTokens` already includes `thoughtTokens`, so OpenBot records
`outputTokens` as the CLI sends it. 1.4.1 and earlier return no `usage`.

Antigravity 1.3.0 keeps `session/prompt` open until its harness reports
`STATE_FULLY_IDLE`. A background task can thus keep a turn open after answer text
arrives. The adapter streams that text at once. A later tool or thought changes
the same message to commentary. It does not use a quiet period or a usage update
as proof that the turn ended, with three exceptions, when only shell commands hold the prompt: a complete
answer in the agent's own chat, a turn that called `routine_no_update`, and a channel turn that posted its
`channel_result` (`docs/architecture/agents.md`).

Stop sends `session/cancel`, ends the local turn, and saves unfinished tool calls
as interrupted. Before the next message, `session/resume` rebuilds the harness
with the same session ID and saved history. A failed restore keeps that session
available for another attempt. This does not change Antigravity's task database.

Team API v1–v4 do not know `antigravity`. The host hides Gemini agents, models, status, and
sign-in state from peers on those versions, and the `providers-v1` routes omit it. Team API v5
carries Gemini, and the `providers-v2` runtime routes let an owner or admin download or cancel the
host's Gemini runtime. Gemini signs in through a browser on the host. The `provider-host-sign-in-v1`
routes let an owner or admin start that sign-in and see the page through the live view.

### Cursor

The Cursor provider (id `cursor`) starts the Cursor CLI with `cursor-agent acp`. Cursor's terms do
not allow redistribution, so the runtime manager downloads the archive on the user's computer.
`extractZipTree` in `src/main/provider-runtime-archive.ts` extracts the Windows zip and accepts only
entries in its `dist-package` folder; staging renames that folder to `bin`. The CLI's `--version`
is not usable on Windows, where the launcher is a `.cmd` file, so staging writes
`cursor-package.json` and `verifyInstalledRuntime` reads the version from it. A lock install also
checks the SHA-256 of each file in `files`. `resolveCursorCli` looks for `cursor-agent` on `PATH`,
never `cursor`, which starts the Cursor editor. That is the first time that OpenBot starts a new copy. When
the managed copy does not start on Windows, or prints no Cursor version, the error names a security program
as a possible cause and gives the next step (`error.provider.windowsBlockedStart`, #46969). The log keeps
the exit code only.

Sign in is an ACP `authenticate` call with `cursor_login`, in a separate process, as for Gemini.
`CURSOR_API_KEY` in the environment also signs the CLI in. A confined Cursor process gets
`CURSOR_CONFIG_DIR=~/.cursor/openbot-confined` (`cursorConfinedEnv`): the CLI writes
`cli-config.json` when a session starts and fails when it cannot, and that file also holds the
user's permissions. `cursorStatePaths` lets it write `~/.cursor` and protects the user's settings,
hooks, rules, MCP and permission files there and in the CLI config folder, and the
`.workspace-trusted` and `mcp-approvals.json` files in each folder in `projects`. Migration 24 adds
`cursor` to `projection_provider_sessions`.

Cursor asks before each web search and web fetch. A subagent's search has only an "Allow once" answer,
so Cursor cannot remember it. Workspace only leaves the network open, so OpenBot answers these requests
itself for a confined Cursor process (`webRequest` in `CURSOR_ACP_FLAVOR`, checked on 2026.12.15). It
reads Cursor's exact titles: Cursor names an MCP tool `<name>: <tool>`, so such a tool keeps its card.

Since 2026.12.14 the CLI refuses `session/new`, `session/load` and `session/resume` in a folder that
it does not trust. `--trust` trusts only the folder that the process starts in, and a confined
process cannot write the marker that it saves. So before it opens a session, `AcpAgentClient` calls
the flavor's `trustFolder` (`trustCursorFolder`), which writes the CLI's own
`<data home>/projects/<slug of the real path>/.workspace-trusted` marker for the agent folder. The
model list and private prompts use an empty temporary folder (`discoveryFolder`) that gets
the same marker, so OpenBot never trusts the folder that it runs in. The agent already works in its
folder, and earlier CLIs trusted every folder. A custom agent that runs `cursor-agent`, such as Cursor
from the ACP registry, has the same `trustFolder`. The data home comes from the environment of the
agent process, because a custom agent can set its own `CURSOR_DATA_DIR` or home folder.

The CLI holds one sign-in for each computer user: `auth.json` in a fixed folder, or the login
Keychain on macOS, and `CURSOR_CONFIG_DIR` moves only its settings. So a Cursor account after the
first is not a home folder but one Cursor API key (`ProviderKeyAccountSupport` in
`provider-drivers.ts`, `accountSignIn: "key"` in the descriptor). `ProviderCredentialStore` keeps the
key encrypted under `cursor:<account id>`. `ProviderAccounts.connectKey` first asks Cursor whether it
accepts the key (`checkCursorApiKey`, the CLI's own `POST /auth/exchange_user_api_key`), because the
CLI answers a refused key and a failed connection with the same internal error. A process of the
account gets `CURSOR_API_KEY`, an empty `CURSOR_AUTH_TOKEN` and `AGENT_CLI_CREDENTIAL_STORE=memory`.
With the memory store the CLI (checked on 2026.10.01) does not read the sign-in of the computer user
and does not replace it with the tokens of the key; without it, the key's tokens overwrite that
sign-in. The variable is not in Cursor's documentation. So a CLI before 2026.10.01 offers no account
after the first (`supports` of the driver). A Cursor key account has no browser sign-in, no CLI
sign-out and no usage reading, and it is not in an account pool. A joined server adds one through
`provider-account-keys-v1`; the released sign-in routes of `provider-accounts-v1` refuse it.

The CLI reports no usage over ACP. The driver's `readRateLimits` (`src/backend/cursor-usage.ts`)
sends the request that the CLI sends itself, `aiserver.v1.DashboardService/GetCurrentPeriodUsage`
as Connect JSON to `https://api2.cursor.sh` or `CURSOR_API_ENDPOINT`, with the CLI's access token.
The token comes from where the CLI keeps it: on macOS the login Keychain item `cursor-access-token`
(account `cursor-user`), read with `/usr/bin/security` because the CLI writes it with that tool,
then `~/.cursor/auth.json`; on Linux `$XDG_CONFIG_HOME/cursor/auth.json` or
`~/.config/cursor/auth.json`; on Windows `%APPDATA%\Cursor\auth.json`. A Linux CLI from 2026.11.22 with
a desktop keyring keeps its sign-in in the Secret Service (service `cursor-credentials`, account
`cursor-user`) and leaves only `{"storedIn":"os-secret-store"}` in `auth.json`. With that marker the
reader runs `secret-tool search`, not `lookup`, so a locked keyring gives no reading and no unlock
prompt at each poll. It keeps a token until the CLI rewrites `auth.json`, which the CLI does after
each keyring write, and a read with no token (locked keyring, no session bus, no `secret-tool`) for 30
minutes. A Windows CLI from 2026.11.22 leaves the same marker and keeps its sign-in in `auth.dpapi`
next to `auth.json`: `{"version":1,"dpapi":"<base64>"}`, encrypted with DPAPI for the current user.
With that marker the reader decrypts the blob with `ProtectedData.Unprotect` in the system Windows
PowerShell, as the CLI does, and sends the blob on standard input. It keeps the result by the
modification time of `auth.dpapi`, with the same 30 minute reuse for a read with no token. The CLI
uses the Windows Credential Manager only when `CURSOR_CLI_WINDOWS_CREDENTIAL_MANAGER=1`; the reader
does not read it. Cursor does not document
this API. `autoPercentUsed` (Cursor's own models) fills the primary window and `apiPercentUsed`
(all other models) the secondary one, both for the billing cycle; the dock names them by slot for a
`cursor` row, because both windows have the same length. The total of that split plan
(`totalPercentUsed`), which the Cursor CLI shows first as "Included", goes to `tertiary`: the dock
lists it first as "Total", and the rail ring shows it, or a window that is used up, because the
models of that window then stop. Only the usage list and the ring read `tertiary`; the usage limit
check reads the two windows, and the Team API does not send it, so a peer shows the two windows. A
plan with only `totalPercentUsed` fills the primary window. The reader also sends `GetPlanInfo`: on a merged plan (`isMerged`), such as an X
subscription, the included usage covers Grok and Composer only, so `totalPercentUsed` alone fills the
primary window and the dock shows no other models window, as the Cursor app does. The Cursor app
keeps the split for a merged Enterprise team plan; the reader cannot see the membership type, so it
does not. That merged total is the Grok plan quota, so the reading sets `sharedQuotaWith: "grok"`
(not sent on the Team API): the page rail then shows the Grok ring alone when Grok has one. Its
hover card lists the Cursor reading too, and the ring draws the reading with the least left. A failed `GetPlanInfo` keeps the split. No token, a 401 or 403, or no percentage gives no reading. The dock poll calls
`readCursorUsage` directly, as it does for OpenCode, so it does not start the CLI for a reading.

The Grok reading comes from `_x.ai/billing`, the personal billing of the signed-in account. When
`_x.ai/auth/info` gives a `teamName`, the team sets the limits and that billing does not apply, so the
Grok client gives no reading, as the Grok CLI shows no usage for a team account.

Grok 2.x (the `[unified]` build) has no `_x.ai/billing`. When that method is not found, the client
asks `_x.ai/account/usage` on the same connection. `planUsage` gives the percentage, the period and
the reset time, and `onDemand` says if pay-as-you-go continues after 100%. Then a full plan does not
hold a Grok agent until the reset (`refusedWindowReset`), as for Claude extra usage. `managedByTeam`,
`apiKey`, `modelEndpoint` and `noBillingData` have no plan percentage, so they give no reading. Each
other answer, also `planUsage` with no percentage, is a failed read.

Team API v1–v5 do not know `cursor`. The host hides Cursor agents, models, status, and sign-in
state from peers on those versions, and the `providers-v1` to `providers-v3` routes omit it. A route
that reads an agent ID from the body answers 404 for a hidden agent (`requireVisibleBodyAgent`). A
peer cannot create an agent, or add one from a template, the marketplace or an import, when the host
would start it on a hidden provider (`newAgentProvider`). A custom endpoint saved with the id
`cursor` before the provider existed stays visible. Team API v6 carries Cursor, and `providers-v4`
lets an owner or admin download the host's Cursor runtime and sign it in from another device.

Cursor has a tool that waits for a background job or a subagent. Its ACP adapter does not report this
tool (`summarizeToolCall` has no case for `awaitToolCall`; read in 2026.12.15 and 2026.12.23), so
OpenBot sees a turn with no open step and no output. A wait and a hung turn look the same. With the
plain 5-minute stall limit, OpenBot ended turns that waited for a job (#38537). `turnStallMs` of
`CURSOR_ACP_FLAVOR` and of the custom `cursor-agent` agent is 30 minutes. A silent wait of more than
30 minutes still ends the turn. A Cursor step that ACP reports has no limit while it is open.

### Cline

The Cline provider (id `cline`) starts the Cline CLI with `cline --acp`. The runtime manager
downloads the npm platform package `@cline/cli-<os>-<arch>` and stages all of it except
`package.json`. OpenBot checks the CLI and its third-party notices against their pinned hashes.
It also downloads `LICENSE` from the `cli-v<version>` tag and checks its pinned hash. `resolveClineCli` refuses a CLI older than 3.0.68.

By default the CLI runs its sessions in a hub process that it detaches and that other Cline
processes share. That process outlives OpenBot and is outside a Workspace only sandbox, so every
Cline process, the sign-in included, gets `CLINE_SESSION_BACKEND_MODE=local` and
`CLINE_NO_AUTO_UPDATE=1` (`CLINE_ENV` in `provider-drivers.ts`). Sign in is an ACP `authenticate`
call with `cline`, as for Gemini. `CLINE_API_KEY` in the environment also signs the CLI in.
`cline --acp` lists only the models of the session's provider, which is `cline` (Cline Credits)
after that sign-in. `clineFreeModels` (`cline-free-models.ts`) adds the ClinePass and free models of
Cline's public recommended-models list. Each one sets the session's `provider` option (`cline-pass`
or `cline`) before the model, and a listed model sets the session's own provider back.
The CLI's list is a catalog built into it, so it keeps free models that Cline ended.
`clineRetiredFreeModels` reads Cline's public live catalog. A CLI model whose id ends in `:free` is
retired when it is in neither that catalog nor the recommended list. Other models stay, because a paid
model can work without an entry in the catalog. OpenBot keeps the last good catalog. It retires nothing
before the first good read, or when `CLINE_PROVIDER` selects another provider. A retired model stays in
the model catalog with the listing `kept`, so an agent that uses it does not move to a paid model. The
model menus and the MCP tool `list_agent_models` show it only for an agent that uses it, and Settings,
`list_models` and new agents do not offer it.
`clineStatePaths` lets a confined process write `~/.cline/data` and protects the global settings,
the MCP and connector settings, and the cron, task and connector databases there. The agents,
skills, hooks and plugins in `~/.cline` and `~/Documents/Cline` stay read-only. Cline answers a lost
session with the ACP error `-32002`, which `AcpAgentClient` reads as a missing session. Migration 26
adds `cline` to `projection_provider_sessions`.

Team API v1–v5 do not know `cline`. The host hides Cline agents, models, status, and sign-in state
from peers on those versions, as for Cursor. Team API v6 and `providers-v4` carry it, as for Cursor.

### Devin

The Devin provider (id `devin`) starts Cognition's Devin CLI with `devin acp`. The runtime manager
reads `static.devin.ai/cli/current/manifest.json` and downloads
`devin-<version>-<triple>.tar.gz` (`.zip` on Windows) from `static.devin.ai/cli/<version>/`. The
archives hold only `bin/` and `share/`. Staging keeps both, because Devin CLI 3000.11.234 has a
skill that reads its documentation in `share/devin/docs`, and refuses links and other special files.
The manifest gives a SHA-256 for each target and no size, so a `GET` with `Range: bytes=0-0` gives
the download size. `OPENBOT_DEVIN_PATH` selects another executable.

Sign in calls the ACP `authenticate` method `devin-browser`, which opens Devin's page in the system
browser. Devin CLI 3000.11.234 keeps the sign-in in `credentials.toml` of its XDG data folder
(`~/.local/share/devin`). It has no device-code sign-in. For a user at another device, the CLI gives
its page (`https://app.devin.ai/auth/cli/continue`, with a loopback `redirect_uri`) to OpenBot's
`open` command, and `provider-sign-in-relay-v2` relays it to the client's browser (#9561). Only a Linux host
advertises it: on macOS the CLI runs `/usr/bin/open` by its absolute path, and on Windows OpenBot has
no `open` command that the CLI uses, so OpenBot cannot take the page there. Sign out
runs `devin auth logout`. A signed-out Devin process answers `session/new` with an empty model list
and no error. `noModelsWhenSignedOut` reads that list as "sign-in required".

`devinStatePaths` lets a confined process write `devin/cli` and `devin/mcp` in the XDG data folder,
`devin` in the XDG cache folder and `~/.devin/plans`. Its config folder, `credentials.toml` and
`devin/cli/plugins` stay read-only, because every other Devin process loads them. `.devin` and
`.windsurf` in a workspace are project settings, so a confined process cannot write them. A model
change with `session/set_model` does not write a file. Devin answers a lost session with `-32016`
and `{ "cognition.ai/errorKind": "session_not_found" }`, which `DEVIN_ACP_FLAVOR` reads as a missing
session.

Devin CLI 3000.14.30821 keeps a session after a plain `session/close`, also in the background process
that outlives OpenBot for about 10 minutes, and a later `session/load` keeps the MCP servers that the
session got first. It advertises `sessionCapabilities.close._meta["cognition.ai/force"]`, so the ACP
client sends that `_meta` with each `session/close`, and a forced close before it loads a session that
it does not hold. The session then gets the new token of the OpenBot bridge (#12082).

Devin has no plan usage in the dock (`reportsUsage: false`). Over ACP the CLI sends only context
tokens and turn statistics. Its plan quota comes from a private API with the token of
`credentials.toml`, and OpenBot does not read that file or call that API.

No frozen Team API protocol knows `devin`. The host hides Devin agents, models, status, and sign-in
state from peers below protocol 8, and `providers-v8` carries it.

### GitHub Copilot

The GitHub Copilot provider (id `copilot`, issue #4637) starts GitHub's Copilot CLI with
`copilot --acp --no-auto-update`. The runtime manager reads `releases/latest` of
`github/copilot-cli` and downloads `copilot-<target>.tar.gz` (`.zip` on Windows). Each archive holds
only `copilot` (`copilot.exe`). The licence lets an app include the CLI only unchanged, so OpenBot
downloads it and does not ship it. `OPENBOT_COPILOT_PATH` selects another executable. Every Copilot
process gets `COPILOT_AUTO_UPDATE=false`, because `copilot login` refuses `--no-auto-update`. The
install check runs `copilot --version` with it too: without it, the CLI runs the newest package in its
cache and reports that version, so a newer cached package failed the check (#9888).

The executable unpacks its JavaScript package into `pkg/<platform>/<version>` of its cache folder
when that folder is missing. For a managed CLI, OpenBot sets `COPILOT_PKG_CACHE_HOME` to a separate
folder beside each installed version. Verification, sign-in and normal sessions use that folder.
OpenBot removes it with the old version. It leaves the user's shared cache and session history
alone. A confined process gets `COPILOT_CACHE_HOME` and
`COPILOT_PKG_CACHE_HOME` in its own temporary folder (`COPILOT_CONFINED_ENV`), so it never writes a
package that an unconfined process runs.

When Copilot requires sign-in, automatic provider refreshes skip it and automatic updates pause.
A manual refresh, a new sign-in or a change to the saved sign-in file can start it again.

Sign in runs `copilot login`, which opens GitHub's page in the system browser and takes the result
on a `127.0.0.1` callback. A joined computer signs in the host with `copilot login --device-code`,
which prints "visit PAGE and enter code CODE". Copilot CLI 1.0.105 keeps the token in the system
keychain. It prefers `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` and `GITHUB_TOKEN`, in that order, to the
keychain sign-in, so one of them in OpenBot's environment selects the account. The CLI has no
sign-out command: Sign out starts its ACP server and calls the ACP `logout` method
(`acpLogout`). It cannot sign out a token from the environment. A signed-out process answers
`session/new` with `-32000`. Not confirmed: a Linux server with no keychain service, and the form
of Copilot's error for a lost session, which OpenBot reads with the `-32002` rule of a flavor that
sets no `sessionNotFound`.

`copilotStatePaths` lets a confined process write `~/.copilot` (or `$COPILOT_HOME`), with its
settings, instructions, hooks, skills, agents, plugins, MCP configuration and `pkg` read-only,
because every other Copilot process loads them. In a workspace, `.mcp.json`, `.github/mcp.json`,
`.github/copilot`, `.github/hooks`, `.github/skills` and `.github/agents` are project settings, so a
confined process cannot write them. Their parent folders, `.github` and the workspace, cannot be
renamed or removed, so the rules stay on those paths. The CLI reads `.github/instructions` and
`.github/copilot-instructions.md` as well; a confined process can write them, as it can write
`AGENTS.md`.

A Copilot model can read a long chat or think for more than 5 minutes with no update (#10444). OpenBot
cannot tell this wait from a hung turn. So `turnStallMs` of `COPILOT_ACP_FLAVOR` is 15 minutes, as for
Codex, and not the plain 5 minutes. Custom agents have the same limit, because OpenBot does not know
their models. A custom Devin, Hermes or Cursor agent keeps the limit of its provider. After 5 minutes
with no update, the chat shows "No answer yet" with a Stop button. The limits for sign-in and for
opening a session do not change.

OpenBot asks Copilot for its session events on `initialize` (`COPILOT_CLIENT_META` in
`copilot-session-events.ts`). A Copilot custom agent uses the same rules (`COPILOT_SESSION_EVENTS`).
Checked with Copilot CLI 1.0.129:

- A subagent writes on the session of its parent. Its updates have
  `_meta["github.com/copilot"].agentId`. `#subagentUpdate` moves them to the subagent's card
  (`SessionSubagents`), so they are not in the agent's reply. A finished subagent that gets more work
  sends no second `subagent.started`, so `assistant.turn_start` with its `agentId` starts it again.
- Copilot does not answer `session/prompt` while a background shell or agent runs. The root event
  `assistant.idle` tells that the reply is complete, so `#endReplyWhenIdle` ends the turn and the
  prompt outlives it. The chat then shows background work. A later reply of Copilot opens a turn of its
  own (`#catchHeldReply`). A failed reply also keeps its background agents.
- A new `session/prompt` after `assistant.idle` ends the held prompt with `cancelled` and keeps the
  background work. During a reply, it stops the running command, so OpenBot does not steer with it.
  Copilot announces `_meta.steering`, and `_session/steering` moves a running command to the background.
  A CLI that does not announce it keeps the message in the queue.
- "Stop background work" closes the session, because `session/cancel` does not end a background shell.
  The next message loads the session again. An idle session with a held prompt stays open for 4 hours.
- A declined action ends the Copilot turn with the text "Info: Operation cancelled by user". OpenBot
  hides this text and sends `DECLINED_ACTION_NOTE` in the same turn, at most 5 times.
- `tool.execution_start` gives the MCP server and tool of a call, and tells which steps are searches.
- After "session event delivery failed: session not found" or "session lock unavailable", each later
  prompt of that process fails. OpenBot ends the process, and the next message loads the session in a
  new one. These two texts are from t3code #26651. OpenBot did not see them in a real run.

No frozen Team API protocol knows `copilot`. The host hides Copilot agents, models, status, and
sign-in state from peers below protocol 8, as for Devin.

### Mistral

The Mistral provider (id `mistral`) starts `vibe-acp`, the ACP server of Mistral Vibe. The runtime
manager reads `releases/latest` of `mistralai/mistral-vibe` and downloads
`vibe-acp-<triple>-<version>.tar.gz` (`.zip` on Windows). Each archive is a PyInstaller onedir build:
`vibe-acp` and its `_internal` folder both go to `bin/`, and the macOS and Linux links stay links.
The licence is Apache-2.0. The archive holds it in
`_internal/mistral_vibe-<version>.dist-info/licenses/LICENSE`, so the lock pins its hash in `files`.
`OPENBOT_MISTRAL_PATH` selects another executable. The `vibe` command is the terminal app, not the
ACP server, so the system search looks for `vibe-acp`.

Every Mistral process gets `VIBE_ENABLE_TELEMETRY=false` (`MISTRAL_ENV` in `provider-drivers.ts`).
In Vibe 3.1.0 this stops its usage events, its OpenTelemetry traces and its experiment fetch. An
organization's managed configuration from Mistral is a higher layer, so it can turn telemetry on
again. Only the terminal app checks for updates; `vibe-acp` does not update itself (from the source,
not confirmed in a run).

Each Mistral session runs in a `vibe-acp` process of its own (`sessionProcesses`). Vibe 3.1.2 keeps
one MCP server of each name for the whole process, and its server fingerprint holds the header names
but not their values. In one shared process, each session's `openbot` call went out with the bearer
token of the session that opened last, so OpenBot ran it in that session's chat (#9805). Vibe loads
a session that another process created (`session/load`), so an idle session closes with its
process and opens again in a new one. A process with one session of Vibe
3.2.9 uses about 240 MB on Linux, and 485 MB with 12 MB of text.

A Vibe subagent (`agents.spawn`) or background command (`process.start`) can run on after the turn, but Vibe
reports its start step as `completed` at once and sends nothing when the work ends (#40970). `VIBE_OWN_WORK`
(`src/backend/vibe-background-work.ts`) reads the ID of the work from that step, and its state from the
files of Vibe in `$VIBE_HOME/logs/session/unified`: `status` in `<subagent id>/listing-summary.json`, and
`finalized` in `<session id>/processes/<command id>/output-state.json`. For about 1 second before a subagent
starts, its `status` is `idle`, so a subagent has ended only when OpenBot saw it run, its token count
changed, or its `status` changed to a failure. A follow-up to a subagent (`agents.send_message`) names no
ID, so OpenBot then checks each subagent whose `parentSessionId` is this session, and drops the ones that do
not start in 30 seconds. OpenBot does not follow the background commands that a subagent starts. While work
runs after a turn, `AcpAgentClient` keeps the session's process with `AcpThread.workHold`, for 4 hours at
most, and checks the files each 5 seconds. When a file cannot be read, such as after a format change in a
new Vibe, the process stays for 30 minutes only. When work ends, OpenBot sends `SELF_WAKE_NOTE` as a turn,
and Vibe puts the result of the work before it, so the agent can post the result. Work that ends during a
turn goes to the model in that turn. After a Stop, the process stays until the work ends, with no wake: Vibe
does not stop a subagent with the turn, and starts it again when a session that stopped during it loads.
`VIBE_DISABLED_TOOLS` turns off `cron` and `create_goal`, because they start turns that an ACP client cannot
see. Vibe joins this list with the `disabled_tools` of the user.
`scripts/antigravity-background-command-e2e.ts` checks the wake with a fake Vibe.

Vibe 3.1.0 lists the ACP auth method `browser-auth`. Sign in calls `authenticate` with it: the CLI
opens Mistral's sign-in page in the browser of the host and polls Mistral until the sign-in ends. It
has no `127.0.0.1` callback and no device code (`localCodeSignIn: null`). A client that sets
`_meta["browser-auth-delegated"]` at `initialize` also gets `browser-auth-delegated`: its `start`
gives the page and opens no browser, and its `complete` polls Mistral until the user finishes there.
That is the code sign-in of a joined server (`acp-delegated` in `provider-drivers.ts`): the host gives
the page on the released providers-v8 `codeLoginStart`, and a client offers it only on a
host with `mistral-code-sign-in-v1`. Vibe 3.2.2 signs in with OIDC. On a host with a display (a
server runs OpenBot on Xvfb), its automatic choice gives a page that returns to
`http://127.0.0.1:8766/callback` on the host, which the user's device cannot open (#28165). So this
sign-in sets `VIBE_CLI_OIDC_FLOW=device`: the page is Mistral's device page with the code filled in.
Mistral asks the user to compare that code, and asks for it when the address has no code. So the reply
is a `code` with the `userCode` that Vibe gives (#45053), and a `link` only when Vibe gives no code.
Vibe 3.2.1 and earlier use OIDC only when `VIBE_CLI_OIDC_ENABLED` is on, so by default they keep the
console page and the variable changes nothing. That
sign-in saves an API key in the system keychain (`ai.mistral.vibe`, `MISTRAL_API_KEY`), or in
`$VIBE_HOME/.env` when there is no keychain, and can write the provider and console address to
`config.toml`. Vibe 3.2.9 removed `VIBE_CLI_OIDC_ENABLED`.

The OIDC sign-in saves short-lived tokens and a refresh token. Vibe renews them when the ID token
expires (about 15 minutes in #37621) and only then saves the new ones. By default they are in the system
keychain (`ai.mistral.vibe.oidc`), or in `$VIBE_HOME/oidc_tokens.json` (mode 0600) when there is no
keychain. A confined process on macOS cannot write the Keychain, so the renewed tokens were lost and
Mistral was signed out (#37621). So on macOS every Mistral process gets `VIBE_TOKEN_STORE=file`
(`MISTRAL_ENV`), which keeps the tokens in that file. The sandbox does not get Keychain access: a
confined agent could then delete or replace the login keychain, as for Gemini (#2988). File mode does
not read a Keychain sign-in, so a macOS user of an older OpenBot signs in one more time, and `vibe` in
a terminal keeps its own sign-in until Disconnect: in file mode, the sign-out of Vibe also deletes and
revokes the Keychain sign-in (`_clear_leftover_keyring`, checked in the source of Vibe 3.2.9). The variable does not move an API key of the older sign-in.

`MISTRAL_API_KEY` in OpenBot's environment also signs in. A signed-out process answers
`session/new` with `-32000` and "Missing API key for mistral provider.". Sign out starts the ACP
server and calls `_auth/signOut` (`acpLogout`). It cannot sign out a key from the environment:
Vibe refuses with `-32602`. The keychain item of an API key is global, so Mistral has no added accounts.

`mistralStatePaths` lets a confined process write `$VIBE_HOME` (`~/.vibe`) for its logs, locks,
history and caches. Its settings stay read-only, because every other Vibe process loads them:
`config.toml`, `.env`, `trusted_folders.toml`, `hooks.toml`, `AGENTS.md`, `tools`, `skills`,
`skills.toml`, `skills-registry-cache`, `agents`, `prompts`, `plugins`, `projects.toml`,
`local_projects.toml`, `managed_config_cache.json` and `connector_bootstrap_cache.json`. Vibe writes
`trusted_folders.toml` at startup when it is missing, and stops when it cannot. So OpenBot makes an
empty file first (`makeMistralTrustedFolders`), and never changes one that exists. `.vibe` in a
workspace is project settings, so a confined process cannot write it.

Vibe 3.1.0 reads `AGENTS.md`, `.vibe` and `.agents/skills` only in a trusted folder. Its ACP trust
decision writes `trusted_folders.toml`, so OpenBot sends the workspace in the session's
`additionalDirectories` instead (`workspaceAsAdditionalDirectory` in `MISTRAL_ACP_FLAVOR`). A folder
there is trusted for that session only.

A model or thinking change with `session/set_config_option` applies to the session, and then Vibe
saves it as the default in `config.toml`. A confined process cannot write that file, and the save
fails with `-32602` and "Layer 'user-toml': cannot write config file". `AcpFlavor.configSetUnsaved`
reads that failure as a change that applied. A Full access Mistral agent saves the value, so it
becomes the default of each new Vibe session, also in a terminal. Vibe answers a lost session with
`-32602` and `{ session_id: <id> }`, which `MISTRAL_ACP_FLAVOR` reads as a missing session.
An older Vibe cannot read a session that a newer Vibe saved, and a block of the newest Vibe moves the
copy back to the pinned version. So keep the pin close to the newest Vibe. Vibe 3.1.0, the pin before
3.2.9, refused the tool calls that 3.1.5 saved with `-31002` and "Invalid request parameters
(effect.toolCallId: Extra inputs are not permitted)", and each message in that chat failed (#16320).
Vibe 3.2.9 opens the sessions of 3.1.0, 3.1.5 and 3.2.0. Vibe 3.1.0 also refuses the plugin skill
names of 3.1.1 and later (`vibe-security:<skill>`), with `-31002` and "Invalid Unified session
store: …". Of these two answers, `isUnloadableSession` in `acp-client.ts` reads only the second as a
missing session, on `session/load` and `session/resume`, so the chat starts a new Vibe session with the
history handoff, as for a damaged session database (#19447).
Vibe refuses to save a session state larger than 64 MiB, which a few large pictures in one turn can
reach (mistralai/mistral-vibe#1876). The turn fails with "stored JSON document is at capacity:
runtime-state.json", and that session never continues. `refusedSessionFailure` in `thread-items.ts`
reads the failed turn as a refused session, and `isUnloadableSession` reads the same text after a
restart, so both start a new session with the history (#36585).

No frozen Team API protocol knows `mistral`. The host hides Mistral agents, models, status, and
sign-in state from peers below protocol 8, and `providers-v8` carries it.

### Kimi

The Kimi provider (id `kimi`) starts the Kimi Code CLI with `kimi acp`. The runtime manager
downloads Kimi Code 2.x from `MoonshotAI/kimi-code`. Each release archive contains one executable,
`kimi` or `kimi.exe`. The installer checks the archive and extracts it into `bin`. It gets the
MIT license from the same tag. The lock holds the hashes of the archive, executable and license.
The update check reads the stable version of `@moonshot-ai/kimi-code` from npm. For a different
2.x version it checks the exact CLI tag and archive digest on GitHub. This repository also publishes
the Kimi desktop app. The latest release of the repository can be a desktop release.

When Kimi is on, the runtime manager automatically upgrades a managed Kimi CLI 1.x installation
to Kimi Code 2.x. It waits for the provider to become idle before it switches. A system CLI in
use or an explicit `OPENBOT_KIMI_PATH` prevents the automatic upgrade. The blocklist still
applies. OpenBot verifies an old pinned copy against the hashes in
`kimi.legacy`. The 1.52.0 archives include a Python runtime with relative symbolic links. Only
this older package needs those links. `resolveKimiCli` accepts version 1.52.0 and newer.

On Windows, Kimi needs the `bash.exe` of Git for Windows. Without it, Kimi Code 2.x answers
`initialize` and then exits at `session/new`, and Kimi CLI 1.x can return the reason as an error.
OpenBot recognizes both texts (`reportsMissingKimiGitBash`) and shows `error.provider.kimiNeedsGit`.
It does not look for Git itself, because Kimi has its own search order. A signed-out Kimi shows the
sign-in first: it refuses the session before it needs `bash.exe`.

OpenBot sets `KIMI_CLI_NO_AUTO_UPDATE=1`. Kimi Code 2.x uses `kimi login --region global` or
`kimi login --region mainland-cn` for device sign-in. Kimi CLI 1.x uses `kimi login` or
`kimi login --json` for a device code. On macOS and Linux, OpenBot sets `BROWSER=true` for code
sign-in. To sign out, OpenBot sends the ACP `logout` request to Kimi Code 2.x. It runs
`kimi logout` for Kimi CLI 1.x. Confinement protects the settings, plugins, skills and
executables of the selected CLI in its own folder.

On the first start of Kimi Code, `carryKimiSignIn` can copy the saved 1.x sign-in if there is no
2.x sign-in. A marker prevents a second copy after sign-out. If Kimi Code confirms that the saved
1.x session ID is missing, OpenBot runs `kimi migrate --run` once per client and tries the imported
ID `ses_<uuid>`. New sessions in 2.10.1 use `session_<uuid>`. If migration fails or a listed session
will not open, the old binding stays in place. The normal missing-session path applies only when
the imported session is also missing. The OpenBot chat and original Kimi files stay in place.

Before a new or restored session, `McpToolCheck` asks the connected apps for their tool lists.
It leaves out each tool with an input schema of more than 15,000 UTF-8 bytes. Kimi Code sends each
shared definition in the place of its `$ref`, so that size counts. Kimi CLI 1.x sends it as it is, and
needs tool names that start with a letter and have only ASCII letters, digits, underscores and hyphens.
`mcp-tool-filter-relay.ts` then listens on `127.0.0.1` for one session, with its own token, and removes
these tools from `tools/list` answers. An app with no other tools is omitted. A failed or slow check
leaves the app available. The
check waits up to 10 seconds and does not launch a local command outside a confined agent.
A change to the server settings starts a new check.

Kimi CLI 1.x can return `end_turn` with no output after an HTTP error. Kimi Code 2.x can report
HTTP 403 as an authentication error. `kimi-turn-failure.ts` checks up to 128 KiB at the end of
the local log for 1.x or the session's event file for 2.x. It takes only the HTTP status from a
matching request. If the record is missing, stale or incomplete, OpenBot keeps the usual error
handling. This check never sends the prompt again.

Kimi CLI 1.52.0 has no ACP configuration options, so OpenBot changes the model with
`session/set_model`. Kimi moves the session to the model, and then saves the model as its default in
`config.toml`. A Workspace only Kimi process cannot write that file, and the save fails with `-32603`
and the path in `data.details`. `AcpFlavor.modelSetUnsaved` reads that failure as a model change
that applied. A Full access Kimi agent saves the model, so it becomes the default model of each new
Kimi session, also in a terminal.

The CLI reports no usage over ACP. The driver's `readRateLimits` (`src/backend/kimi-usage.ts`)
sends the request of the CLI's `/usage` command, `GET <base_url>/usages`, with the CLI's access
token. The CLI's version selects the folder: `KIMI_SHARE_DIR` or `~/.kimi` for the Python CLI 1.x,
`KIMI_CODE_HOME` or `~/.kimi-code` for Kimi Code 2.x. Both write `base_url` and the token key into
`[providers."managed:kimi-code"]` of `config.toml`, and the token into `credentials/<key without
"oauth/">.json`. `KIMI_CODE_BASE_URL` comes first, then `base_url`, then `https://api.kimi.com/coding/v1`.
The reader accepts only an `https` address. The rolling 5-hour window (the shortest window of
`limits[]`, else `usages.limit_5h`) fills the primary window. The weekly quota (`usage`, else
`usages.limit_7d`) and the monthly quota (`usages.limit_month_total`) share the secondary window and
`tertiary`, as OpenCode's do: the one that stops a turn first is the secondary window. No sign-in, a
401, 403 or 404, or an answer with no quota gives no reading. The token lasts 15 minutes. Only the CLI renews it: during a turn and,
from Kimi Code 2.10.0, right after it answers `initialize`. An expired token fails the read with no request, and the
dock keeps the last reading. A completed Kimi turn reads the usage again, at most once a minute, and
sends it to the clients only when Kimi gave a quota: an empty usage event clears all readings on the desktop. An account with no Kimi Code plan
has no reading, so a Kimi limit failure stays a turn error. The dock poll calls `readKimiUsage`
directly, with the CLI that the last Kimi client ran on, so it does not start or wake the CLI for a
reading. Before a Kimi client runs, the poll has no reading.

**Refresh usage** with an expired token starts `kimi acp` for a moment (`KimiSignInRenewal`,
`src/backend/kimi-sign-in-renewal.ts`). It sends only `initialize`, waits until the CLI saved a new token, stops the
process and reads the usage. OpenBot never sends the refresh token or writes the sign-in file: each renewal
replaces the refresh token, and the CLI protects it with its own lock, also from a Kimi process that runs. On
Windows, Kimi Code 2.10.1 has no such lock: a process that comes second reads the new token from the file. The
refresh waits 20 seconds at most, but the process can stay for 2 minutes: a stop during the CLI's request loses
the new token and can sign the user out. One process runs at a time, at most once a minute. An older Kimi Code
(checked: 2.8.1 to 2.9.1) renews only during a turn and the Python CLI 1.x only with a session, so a refresh does
not start them and says at once that the usage could not be read.

No frozen Team API protocol knows `kimi`. The host hides Kimi agents, models, status, and sign-in
state from peers below protocol 8, and `providers-v8` carries it.

Team API v4 has its own frozen provider-aware schema and adapters. Versions 1–3 remain registered
with their released provider vocabulary. The host filters OpenCode agents, models, status,
sidebar references, and runtime events before encoding an older client's response. Requests for
an OpenCode agent from those clients return 404. WebRTC keeps its v2 frame transport and selects
the v4 application codec when the peer advertises the `opencode` capability.

Team API v5 is the v4 schema with `antigravity` and `acp` added to the providers and auth kinds
(`v5-base.ts`). WebRTC selects it when the peer advertises `local-providers`, and HTTPS negotiates
it from the protocol range. A v4 peer still gets the filtered view. A peer counts the host's
custom agents from the `acp` models; the host never sends an agent's command, arguments or
environment.

Team API v6 is the v5 schema with `cursor` and `cline` added to the providers and auth kinds, and
`=` and `,` added to the agent model charset for Cursor model ids (`v6-base.ts`). WebRTC and the
event stream select it when the peer advertises `local-providers-v2`, and HTTPS negotiates it from
the protocol range. `GET /v1/agents/models` sends a v1–v5 peer only the ids its charset accepts. A
v5 peer still gets the filtered view.

The v4, v5, v6 and v7 base schemas are one codec, `provider-aware-codec.ts`. Each `v<N>-base.ts` passes
`createProviderAwareCodec` a frozen profile: the providers, the signed-in auth kinds and the agent
model charset. The v7 profile also raises the capability limit from 64 to 128 (`v7-base.ts`).
Nothing else differs between these versions. Do not edit a released profile.

Team API v8 opens the profile: `providers` and `authKinds` are `"open"`, so any id that matches
`OPEN_PROVIDER_ID` (`^[a-z][a-z0-9-]{0,63}$`) passes, and each provider status row can carry a
`displayName` of up to 80 characters (`v8-base.ts`). The codec still rejects a malformed row. A
provider added after v8 needs no new protocol version. The `providers-v8` routes
(`/v1/admin/providers/v8/*`) carry the runtimes as a keyed list, not as one fixed object.

The host hides a provider from a peer below v8 when that protocol's frozen list does not have it
(`FROZEN_PROVIDERS` in `src/main/team-api/provider-visibility.ts`). So a new provider is hidden
from old peers with no change there. Do not edit those lists. A key-only provider
(`KEY_ONLY_PROVIDERS`, now Inception, DeepSeek and OpenRouter) is not in any frozen list, so a v8
peer is the first to see it. The `providers-v8` key routes read, set and clear its key. A key set
there starts the host's Pi download when Pi cannot start, and does not wait for it. Until Pi is
ready no process uses the key, so the route saves only the key; the provider is checked again when Pi
is ready. The `providers-v5` and `providers-v1` key routes refuse its key.

A v8 client keeps the agents of a provider that its build does not know (`ForeignProviderId`,
`AgentProviderRef`). The agent stays in the list and chat works, because the host runs it. The
provider and model pickers show the agent disabled, with "Update OpenBot to use {name}" and the
neutral `unknown` logo. They do not reset the agent. The model picker and the backup models leave
out the models of that provider. Host types (`AgentProviderId`, the database, the drivers) stay
closed.

### Hermes

The Hermes provider (id `hermes`) starts the user's own Hermes Agent with `hermes acp`. OpenBot has
no managed runtime for it: a newer Hermes moves `state.db` and `config.yaml` in `~/.hermes` forward,
and the user's own older Hermes then cannot read them. `resolveHermesCli` looks for `hermes` on
`PATH` and in `~/.local/bin`, and on Windows also in `bin` of `HERMES_HOME` and of
`%LOCALAPPDATA%\hermes`, where the Hermes Windows installer puts it. It reads the version from
`hermes acp --version`, or from `Hermes Agent vX.Y.Z` in `hermes --version` before Hermes 0.14.
On Windows, it refuses Hermes 0.22.6 to 0.23.5 as `outdated`: these versions run `git` on the ACP
input pipe while they answer `session/new`, and can then hang (NousResearch/hermes-agent#156777). The
Microsoft Store and `.appinstaller` package (an alias in `WindowsApps`) has no `git` checkout, so it does
not hang and OpenBot starts it. It also has no `hermes update`: the Hermes app updates it. When
another installed Hermes is not affected, OpenBot starts that one. OpenBot cannot update Hermes, so the
first setup shows Retry in place of Update.
On Windows, `where.exe` for each provider CLI also searches the User and Machine `PATH` that the registry
holds now, after the `PATH` that OpenBot got at start, so a check finds a CLI that was installed or
repaired while OpenBot was open.
The version probe, the agent processes and the sign-in of the CLI get the same `PATH` as
`launchPath` (`cliLaunchPath`), so an npm `.cmd` launcher also finds a Node.js that was installed while
OpenBot was open. The variable keeps the name that the process has (`Path`), because two names that
differ only in case break some Windows tools. `cmd.exe` cannot find a program with a `PATH` of more
than 8,191 characters, so a longer result is not used and the start-time `PATH` stays. A refresh by the
user and a new start of one provider for a waiting routine read the registry again.
A stdio MCP server gets the same merged `PATH` (`windowsLaunchPath`), and OpenBot looks for its command
there, so `npx` finds a Node.js that was installed while OpenBot was open. OpenBot does not add these
folders for a server that has its own `PATH` setting. Each MCP server test reads the registry again.
Custom agents (`agentLaunchPath`) keep the start-time `PATH`.
When OpenBot got no `HERMES_HOME` at start, each Hermes check on Windows reads the User, then the
Machine `HERMES_HOME` that the registry holds now. OpenBot then uses that folder for the program
search, the version check, the start, the sign-in and the import, and gives it to Hermes, so a custom
Hermes folder that the user saved while OpenBot was open works without a restart. A `HERMES_HOME`
that OpenBot got at start always wins. `reg.exe` writes in the code page of the console, which damages
a folder name such as `José`, so it only tells whether a value exists. Windows PowerShell then gives the
value as character codes. When that read fails, OpenBot keeps the last folder that it read.

OpenBot looks again for the CLI of a `not-installed` or `outdated` provider (`recheckMissingProviders`)
when the Providers page of this computer opens or gets focus, and when an agent calls `list_models`,
`create_agent`, `update_profile` or `update_agents`. The agent's call checks only the providers that it
names, or all of them when it names none. It waits up to 20 seconds for the provider and its models,
then answers with the present state, and the start continues. Calls that name no provider read the login
shell `PATH`, the Windows registry and the version of an outdated CLI at most once in 15 seconds.

The same agent calls start a provider that OpenBot paused after 3 failed starts, one time for each call and
with the same 20 second wait (`#startPausedForAgent`, #42828). The failures stay counted, so a failed try
plans no retry of its own, and it shows no alert. After such a try, a call that names the provider starts
it again only after 30 seconds, and a call that names no provider only after 5 minutes; an action of the user
on the provider ends this wait. Calls that name no provider start at most two of them at a time. A provider that waits for a fix by the user stays stopped
(`userMustFixStart`), and one with an open sign-in or a CLI update is not started. The Providers page and the
automatic refresh do not start a paused provider. Such a start ends after 60 seconds and does not change the
learned start limit. A message, a refresh, a sign-in, a new key, a CLI update or a switch to off ends it at
once (`#endAgentStart`), so a program that hangs does not hold an action of the user.

A missing CLI is `not-installed`. On macOS and Linux, with no `OPENBOT_HERMES_PATH`, its row has a
Download: `HermesInstaller` (`src/main/hermes-installer.ts`) runs the official installer as the
OpenBot user. The script is pinned to the commit of one release (`HERMES_INSTALLER`), and OpenBot
checks its SHA-256 before it runs. It runs one `--stage <name> --json` at a time, with no browser,
computer-use or setup stage, so each stage moves the progress bar and Cancel stops its process
group. Hermes goes to `~/.hermes` and `~/.local/bin/hermes`, as a terminal install puts it, and
OpenBot does not update or remove it. The installer status is an optional `providers.hermes` in the
runtime snapshot: `not-downloaded`, `downloading`, `finishing`, `download-error`, and `ready` when
Hermes is installed, so that a server's row offers its Connect. Team API protocols below 8 never
carry it; `providers-v8` adds the row, and an older client drops it. On Windows and with
`OPENBOT_HERMES_PATH`, the row opens the `hermes-install` guide. The process keeps
the user's `HERMES_HOME` (or `~/.hermes`, `%LOCALAPPDATA%\hermes` on Windows), so the user's memories,
skills, sign-ins and `SOUL.md` apply. `hermesStatePaths` lets a confined process write that folder
and protects the Hermes code, `config.yaml`, `.env`, `SOUL.md`, skills, hooks, cron, plugins and
profiles in it. On a server, that is the Hermes of the service user (`/var/lib/openbot`, or `/data` in
Docker); the server packages include `libatomic1`, which the Node.js of the Hermes installer needs.
`scripts/hermes-server-e2e.ts` installs Hermes in the release image with `HermesInstaller` and runs a
turn on a mock model.

Sign in runs `hermes auth add nous --type oauth`, the Nous Portal device-code login. Its first
question imports shared Nous credentials, and EOF answers yes, so the code sign-in closes the CLI's
input (`closeInput`). `parseCliCodePrompt` takes the `Open:` URL, not the `Portal:` URL that Hermes
prints first. `signInFile` watches the change time of `auth.json`, so a `hermes setup` or `hermes
auth` in a terminal ends a `sign-in-required` state. Models are `provider:model` ids with the name
`<Provider> · <model>`; the picker groups them by provider. A `nous:` model counts as a
subscription in analytics.

Hermes 0.21.5 advertises `session/resume`, but a resume of a missing session makes a new session
and the reply does not carry its id: each later prompt to the saved id would end as "refusal".
`HERMES_ACP_FLAVOR.loadInsteadOfResume` restores with `session/load`, whose reply for a missing
session is null, which the SDK gives as `{}`; a reply with no `modes` is a missing session.
Hermes before 0.22.1, and Hermes 0.22.2, keep one MCP server of each name for the whole process,
so in one shared process each session's `openbot` call went out with the bearer token of the first
session. OpenBot then ran it as that session's agent, and a message to that agent was refused as a message to
itself (#13120). Hermes 0.22.3 gives each session its own servers (`GatewayACPAgent`,
`gateway/session_local_mcp.py`). Hermes 0.22.1 had them too, but Hermes 0.22.2 is a rebuild of the
older line without them, and shares the servers again (#15923). Both Hermes flavors set
`sessionProcessesBefore: "0.22.3"`: when `initialize` reports an older `agentInfo.version`,
each session runs in a Hermes process of its own, as for Mistral. Hermes keeps its sessions in
`state.db`, so an idle session closes with its process and loads again in a new one. A version that
`isVersion` does not read keeps the shared process.
Hermes reads only one project context file: `.hermes.md` or `HERMES.md` before `AGENTS.md`. It
reads that file only when a session starts and keeps the text for the whole session. So OpenBot
keeps a fingerprint of the agent's instruction file for each Hermes session in `provider-toolsets`,
and starts a new session with the chat handoff when the text changed, but not during a running turn
or while the session holds background work, whose answer a new session would lose. Hermes
reads project skills only in a git root that `skills.trusted_project_dirs` names. A Hermes turn can
stop sending updates while the agent compresses a long chat. The built-in and custom Hermes
clients wait up to 12 minutes without activity before they stop the turn. Sign-in, session setup
and other providers keep their existing limits.

Hermes runs each top-level `delegate_task`, and a `terminal` command with `notify_on_complete`, in the
background. When the work ends, Hermes starts a turn by itself and sends the answer with no open
`session/prompt` (#21170). For an agent that names itself `hermes-agent` in `initialize` (the built-in
provider, `hermes acp` and a wrapper script), OpenBot does this:

- The first new message, thought or tool call ID opens a turn with `unprompted: true`. It ends after
  15 seconds with no update, as for OpenCode. The service notices of Hermes have no message ID and
  open no turn.
- The tool result that reports a background start keeps the session for 30 minutes.
- Hermes does not stop its own turn on `session/cancel`, and also not on `session/close` with a
  `session/resume` (checked on v1.0.3). After a stop of such a turn, OpenBot hides its output and
  refuses its approvals until the next message of the user. A step that needs no approval can still
  run in Hermes.
- An answer that comes in the 30 seconds after the stop of a prompted turn is hidden, as for each
  other agent.

When Hermes reports `admitted_turn_failed`, OpenBot reads the structured `failure_reason` or a
known error message from Hermes. It can identify account, model, input, network and service
errors even after partial output. Some older Hermes clients send an HTTP error as a reply with
`end_turn`. OpenBot counts that reply as a failure only when Hermes sends no token usage and the
whole reply matches a known Hermes error report with an HTTP status. A reply that quotes an
error in other text stays in the chat. OpenBot redacts and limits the provider detail before
display. A failed turn whose reply has a paragraph that starts with a credit notice of Hermes
("Billing or credits exhausted: " or "Provider reported usage/credit exhaustion (unverified ...): ")
is a billing failure, with any HTTP status. A plan limit in the notice stays a usage limit. When the
reply starts with that notice, it does not count as work, so the backup model answers the message again.
An unknown failure keeps the general Hermes error. Team API protocols below 8 hide Hermes.
Protocol 8 and newer carry it as any other provider ID.

Hermes 0.22.7 to 1.1.2 refuses a turn when one MCP server of the session does not connect in 5
seconds (`acp_mcp_discovery_failed` in its log), and sends only `admitted_turn_failed` and a general
notice. When the turn has no other text, no thought and no tool call, OpenBot opens the session again
one time and repeats the message (`refusedStart` in `acp-flavor.ts`). It renews the tokens of its own
servers for this, because Hermes finds the servers again only when the list changes. Hermes then
leaves out a server that still does not connect, and names the servers that it kept. OpenBot reports
the other ones as not available in that chat (#11387).

OpenBot gives its Hermes agents two `agent` settings, `HERMES_AGENT_SETTINGS` in
`src/backend/hermes-settings.ts`: `coding_context: focus` shows the skills of non-coding categories
by name only, and `disabled_toolsets: [browser]` removes the Hermes browser tools, because each agent
has `openbot_browser`. `hermesSettingsEnvironment` writes them to a `config.yaml` in
`<provider state>/hermes-settings/<hash>/` and sets `HERMES_MANAGED_DIR` to that folder. Hermes
merges a managed `config.yaml` over the user's, and a Hermes process that saves its settings removes
the managed keys from the user's file. So OpenBot sets only the keys that the user's `config.yaml`
does not have, and sets nothing when `HERMES_MANAGED_DIR` is set, when `/etc/hermes` exists, or when
it cannot read the user's file. The chat client and the profile client both get the folder. This has
two limits. Commands that the agent runs keep `HERMES_MANAGED_DIR`, so in them
`hermes config set` refuses the two keys as "managed by your administrator". OpenBot reads the
user's file when the Hermes process starts, so a key that the user adds while an agent runs applies
only after the next start, and a settings save of that process can remove it from the user's file.
`bun run bench:hermes-prompt-settings` measures each setting with real
turns on a free Nous Portal model in a temporary Hermes profile, and writes
`.openbot-build/hermes-prompt-settings-bench/report.json`. On Hermes 0.21.5 the two settings take a
reply from 14,524 to 12,159 prompt tokens (−16%). A Hermes home outside `~/.hermes` installs its
own runtime and rewrites the shared `hermes` launchers, so the bench uses a profile, which shares the
user's runtime, and stops when the launchers change.

Hermes hides all MCP tools behind its own `tool_search`, `tool_describe` and `tool_call`. In Hermes
0.23.1, the default `tools.tool_search.enabled: auto` is the same as `on`, and a session cannot turn it
off. Behind OpenBot's own search, the model had to find OpenBot's `tool_call` with the Hermes search,
and the Hermes `tool_call` refused `openbot.channel_result` (#9312). So the Hermes flavors, also that of
a custom `hermes` agent, set `catalogAsMcpTools`: `AcpAgentClient` gives the bridge `withCatalogTools`,
which adds each catalog tool to its namespace and removes only OpenBot's `tool_search`.
OpenBot's `tool_describe` and `tool_call` stay listed, so Hermes agents get tool guidance on demand
from OpenBot's `tool_describe` instead of duplicating guidance across each schema's root
`description`. Hermes names a tool `mcp__editor_openbot_<tag>__<tool>`, and the developer
instructions give that form. The browser core guidance comes with the first browser result
(`browserToolsPrimer`), as for the other providers. With the Hermes search off, the model gets all
tools without duplicated guidance essays in the schemas.

Hermes saves each ACP session, and its `session/close` keeps the transcript. It has no
`session/delete`. So OpenBot deletes the sessions that it opened for itself with
`hermes sessions delete <id> --yes` (`sessionDeleteCommand` in `acp-flavor.ts`): the helper sessions
(finish check, memory review, thread title and similar), the model list session and the usage prompt
session. A helper client deletes its sessions after its process stops, and the main client deletes its
model list session at once. The command gets the executable and the environment of the agent, and its
`--profile` or `-p` argument, before or after `acp`: each Hermes profile has its own sessions. A custom
agent that starts `hermes acp` gets the same cleanup. `hermes-acp` does not, because it has no `sessions` command. The deletes run one
at a time in the background. Hermes refuses the delete of a session with a running turn; OpenBot tries
that delete one more time after 10 seconds. A session can stay when OpenBot quits before its delete.
When Hermes advertises `session/delete`, OpenBot uses that in place of the command.
`scripts/acp-flavor-e2e.ts` checks these cases.

### Custom agents

The provider `acp` runs ACP programs that the user saves. The model id names the agent:
`<agentId>/<model>`, or `<agentId>/default` for an agent that lists no models. So `agent_json` does
not change, and the agent id pattern (`CUSTOM_AGENT_ID_PATTERN`) has no `_`, which `isAgentModel`
refuses. `src/backend/custom-acp-agents-client.ts` is one `AgentClient` over one `AcpAgentClient`
for each agent and working folder, which it starts when a thread first needs it: an agent can serve
one folder for each process (Command Code refuses a session in a second folder). `model/list` uses
one more process for each agent, in a private temporary folder, so the probe session never opens on
a process that serves a thread. A session id gets the prefix `<agentId>:<folderTag>:` (12 hex
characters of the SHA-256 of the folder), so two agents, or two folders of one agent, that give the
same session id stay apart; a session saved before this keeps its `<agentId>:<sessionId>` id, and
the folder of its resume finds its process. Requests that an agent sends get an id of the router's
own. A thread on another agent than its model reads as a missing session, and the
runtime hands the conversation over as for a provider switch. When a process that serves a thread
exits, the router exits, and every custom agent restarts. When a model list process exits, the
next list starts another.

A custom agent whose command is `copilot` runs each session in a process of its own
(`sessionProcesses`), as Mistral does (#32571). Copilot refuses `session/load` with "Session <id> is
already loaded" (code -32602) while its process holds the session. In a shared process, a model or
effort setting that failed after the load left the session open in Copilot, and each later message
got this refusal until OpenBot restarted. With a process for each session, a failed opening, an idle
release and a reopen stop that process, and a new one loads the session with its history. Checked
with Copilot CLI 1.0.127 and 1.0.129 on Linux; not checked on Windows. Each open Copilot chat costs
one process (about 110 MB with one short chat, 1.0.129), and opening a saved chat takes about 1 second instead of 0.5 seconds.
`ACP_IDLE_SESSION_LIMIT` keeps up to 4 idle sessions open. After an error that a process gives until it
restarts (`refusesUntilRestart`), the next message of that chat gets a new process.
When that process exits in the middle of an answer, the answer continues one time by itself, as with a
shared process (`continuesCutSessionProcess`). `scripts/acp-flavor-e2e.ts` and
`scripts/acp-cut-answer-e2e.ts` check these cases.

`src/main/custom-agent-store.ts` keeps `custom-agents.json`: env names in plain text and all env
values in one `safeStorage` ciphertext. `list()` returns summaries; only the backend gets the
values. `customAgents.check` starts the program in a temporary folder, sends `initialize`, opens one
`session/new` there with no MCP servers to read the model names, and stops its process group. A
failed `session/new` (an agent that needs sign-in first) gives no models and does not fail the
check. The registry install check (`acp-registry-install.ts`) sends `initialize` only. The scan (`src/backend/acp-agent-scan.ts`) looks up the preset names on the
login-shell `PATH` and in the user's folders, and never starts a file. An agent and its check start
with the `PATH` that its command was looked up in (`agentLaunchPath`): the absolute folders of the
login-shell `PATH`, then those of OpenBot's own, so an app that Finder starts can still run a
`#!/usr/bin/env node` agent. A `PATH` saved on the agent wins. Claude agent sessions start with the
same `PATH`, so their Bash tool and hooks find the user's tools; an `env.PATH` in the Claude settings
wins. The agents run confined with no state paths. Migration 23 adds `acp` to
`projection_provider_sessions`. The host hides `acp` agents, models, status, and sign-in state from
peers before protocol 5, and the `customAgents` IPC group is local only.

A custom agent can have a usage prompt (`usagePrompt`, "Usage command" in the form), one line such
as `/usage`. `customAgents.usage` asks each agent that has one: `ProviderRuntime.customAgentUsage`
sends it through `readUsageText` on the agent's model list process, in the session that no thread
owns (`privatePrompt`). The answer is redacted and kept to `CUSTOM_AGENT_LIMITS.usageAnswer`
characters. OpenBot does not read a percent from it, so `acp` keeps `reportsUsage: false`: the rail
shows the agent's logo with no ring, and its hover card shows the text. The renderer polls with the
plan usage interval, only while the local server is active. One read runs at a time, and a read from
the last minute answers the next request. While `acp` is released, the read returns the last answers
and starts the router again only when an answer is older than an hour or its prompt changed. The idle
check does not stop `acp` while a read runs. A read does not count as use, so an idle `acp` still
stops at a later check. A read that times out cancels the prompt in the agent. A prompt that the
agent does not answer itself is a
model turn on each read. The registry install result of `acp-registry-v1` has no `usagePrompt`, so
the summary check accepts a summary without it. An older build drops `usagePrompt` from `custom-agents.json`
the next time it saves the file. An instance transfer does not carry it, because the import never
saves a custom agent.

A custom agent can refuse the HTTP MCP servers of `session/new`, for example the Doubao CLI, which
reports `mcpCapabilities: {}` and takes only stdio (#16513). When the refusal says so, OpenBot
opens the session again with the same servers as stdio entries. Each entry runs
`resources/agent-runtime/mcp-http-forwarder.mjs` with the managed Bun, and the script sends each message to
the HTTP server. The first refusal downloads Bun when it is missing, and waits up to 60 s. Without Bun, or
when the agent refuses the stdio entries too, the session opens with no servers and the user gets a note.
Bun starts in its own folder (`--cwd`), so a `bunfig.toml` or `.env` of the workspace does not change the
script. OpenBot offers stdio at once only after a session opened with it. `bun run test:acp-refused-mcp` checks this.

### Local detection and endpoint edit

The `providerDetection` IPC group scans local model servers and custom agents, loads the models of
an address, and reads and writes the Local detection settings
(`src/main/provider-detection-settings-store.ts`). `customProviders.update` edits a saved endpoint:
a key or headers that the renderer does not send stay as stored, and a new origin with a kept key is
refused. Both are local only: `providerAdmin` and the Team API take `PeerCustomProviderChanges`
(`list`, `save` and `remove`), so a peer cannot reach them. The renderer
store (`features/custom-providers/stores/provider-detection-store.ts`) marks the found rows that are
saved, and a joined host gets no detection and no Edit.

### Local provider switches

The Providers section can turn each built-in provider off on this computer.
`ProviderUseSettingsStore` saves the choices in `openbot-provider-use-v1.json`.
A missing file leaves all providers on. An unreadable or newer file stays unchanged.

`ProviderRuntime` filters off providers before CLI checks and model discovery. It also
refuses explicit connection and sign-in requests for them. The managed runtime loader
skips their executable version checks. Turning a provider on checks it again.

`AgentService` uses the model-assignment lock when it turns a provider off. It refuses
the change while an agent uses the provider. New model assignments use the same lock.
One lock covers the checks and the save of each on/off change. The start of a provider that is turned on
runs after that lock is free, so a slow start does not hold the switches of the other providers.
The answer to "on" comes after the save, while the provider still starts in the background: a joined
desktop waits 15 s for an answer, and a start can take 30 s or more. Status events bring the result of the
start. The start is not in the scope of the runtime, because the stop of the app waits for that scope.
Admins of a joined server use the same switch through `provider-use-v1`. Remote clients receive the
host's filtered model list.

### Provider variables

Each provider page in Settings → Providers has an Environment section: variables that each process of
the provider starts with, such as API keys and base URLs (`provider-environment-v1`,
`src/main/provider-environment-store.ts`). Claude, Codex and Gemini take them. Names and plain values
are in `openbot-provider-environment-v1.json`. A sensitive value is in the encrypted provider key file
under `openbot:provider-env:<provider>:<NAME>`; a read gives `stored: true` and never the value. The
host refuses an invalid or repeated name, and a name that OpenBot sets for each process
(`PROVIDER_ENVIRONMENT_RESERVED_NAMES`: `PATH`, `HOME`, `NODE_OPTIONS`, the process marker and the
account folder variable). `ProviderClientContext.providerEnvironment` gives each spawn the values, after
OpenBot's own, so they replace a saved key or an inherited value of the same name. A change restarts
the provider when its turns end (`ProviderRuntime.spawnSettingsChanged`), and an agent's own process,
such as one of an account after the first, before the agent's next turn.

An agent has one own process for each provider and account that its threads, routines and chats use
(`ownProcessKey`), so work on two accounts runs at the same time (#43153). The end of one process
touches only the work of its account. A session that moves to another account is released from the old
process before it opens in the new one. A move of the agent stops the process of the account that it left
(`ProviderRuntime.releaseAgentProcess`), and each other process stops when it is idle.

An agent's own process has two keys (`ProviderRuntime.#ownProcessKeys`). The settings key has the
account, the folder access, the GitHub access and a count of changed variables, keys, endpoints and
sign-ins. When it differs, new turns wait until the agent's other work on that process ends
(`agent-client-changing`).
The process key has the CLI version and a count of new shared processes. When only that differs, such
as after a CLI update or an exit of the shared process, new turns join the own process that runs. The
first turn that starts with no other work on that process replaces it (#38611). There is no time limit: a
process that always has work stays on the earlier version. A changed sign-in of the provider's first
account holds only an own process that uses that sign-in. The version cleanup keeps
the CLI folder that an own process or a shared provider process uses
(`ProviderRuntimeManager.setRunningExecutables`), and stamps it, so another OpenBot process on the same store
keeps it too. OpenRouter, DeepSeek and Inception run on Pi and can stay on its earlier version after an update.

A proxy such as [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI), which signs in to many
accounts and shares the requests between them, is one use:

| Provider | Variables | Requests |
| --- | --- | --- |
| Claude | `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, and an empty `ANTHROPIC_API_KEY` | `POST /v1/messages` |
| Codex | `OPENAI_BASE_URL` (with `/v1`) and `OPENAI_API_KEY` | `POST /v1/responses` |
| Gemini | `AGY_LLM_GATEWAY_URL` and `AGY_LLM_GATEWAY_API_KEY` | `/v1beta/models/...`, and the model list from `/v1/models` and `/v1beta/models` |

Each sends the key as `Authorization: Bearer`. The token of Claude Code comes before a claude.ai
sign-in, and Claude Code then reports itself signed in, also on a server with no Claude login. With
`ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` in the variables, OpenBot does not give the saved
Anthropic key, which Claude Code would send as `x-api-key` next to the token. With
`AGY_LLM_GATEWAY_URL` or `GEMINI_API_KEY`, it does not give the saved Gemini key. Without "Use my
Claude Code setup", OpenBot copies the `env` of the user's Claude settings into the flag settings,
which come before the process environment; when the variables name a gateway (`ANTHROPIC_BASE_URL`
and `ANTHROPIC_AUTH_TOKEN`), the copy leaves out the variables that choose the API and its credential
(`withoutReplacedGateway` in `claude-client.ts`). With the setup on, the user's settings file loads as
it is and its values still win.

Codex does not read a base URL from its environment while it has a ChatGPT sign-in, so
`codexVariableOverrides` turns `OPENAI_BASE_URL` into `-c` overrides of the app-server: a model provider
`openbot_environment` with `wire_api=responses` and, when the variable is there, `env_key=OPENAI_API_KEY`.
Checked with Claude Code 2.1.325, Codex 0.167.2 and Antigravity CLI 1.5.9 against a local server that
logged each request. Grok is not in the list: with a Grok sign-in, Grok CLI 1.0.52 sends the Grok token
to `GROK_XAI_API_BASE_URL` and ignores `XAI_API_KEY`.

The user's own Codex settings can also give Codex another model provider (`model_provider`, such as
Ollama) or a model list file (`model_catalog_json`). Codex then lists those models in `model/list`, and
OpenBot shows them on the ChatGPT tab (#9956). With each good model list, `readCodexModelSource` reads
`config/read` and the Codex status row gets `modelSource`. The model picker shows it on the ChatGPT tab
in place of the pool and version line, so the user sees why the list is not OpenAI's. The
`openbot_environment` provider above is not a source: the user set it on this page, and Codex keeps
OpenAI's list with it. A joined server gives the source on `provider-model-source-v1`.

Codex saves the model provider with each thread and refuses another provider on `thread/resume`. Before a
turn, `codexThreadUsesCurrentProvider` compares the provider in `thread/read` with `model_provider` in
`config/read`. When they differ, OpenBot starts a new Codex session with the history handoff, so the chat
does not send its messages to the earlier address (#41517). When Codex does not give one of the two, the
session stays.

When Codex lists a model with an empty effort list, the model has no effort setting. OpenBot then sends no
effort, because Codex reports the default `none` also when the catalog gives no default. Codex keeps the last
effort of a loaded thread, so OpenBot closes and resumes a thread that had one before the next turn. While the
thread runs a background command or a subagent, a close would stop it. OpenBot then sends the listed default
for that turn (`src/backend/codex-fixed-efforts.ts`). It does the same when the `thread/resume` answer shows
that Codex kept the old settings, and tries again before the next turn.

The commands that agents run can read the variables: Claude Code and the Antigravity CLI pass their
environment on, and Codex leaves out the names with `KEY`, `SECRET` or `TOKEN`. With a proxy, the proxy
picks the account for each request, so the account of an agent and the account pool no longer choose the
account that answers.

### Backup models and failover

An agent keeps an ordered list of backup models (`AgentBackupModels`, at most 8) in `agent_json`.
The settings page, the admin route `agent-backup-models-v1`, and the `update_profile` and
`update_agents` tools set it. "Copy to agents on {model}" on the settings page (desktop, web client and
phone) copies the list, the automatic setting and the "Switch at" percentage to the other agents with
the same provider and model (`packages/team-client/src/backup-model-copies.ts`). It reads each agent
through `agent-backup-models-v1`, because an agent on a backup matches by the model in
`usageLimitReturn`, and leaves out the own model of each agent. It reads the accounts of the agents first and stops when that
fails, because the own model includes the account. It then writes agent by agent, so a
failed write does not stop the others.
When the list is automatic, `UsageLimitGate` and `AgentService.#usageLimitMove` move the agent to the
first ready model in the order that no hold covers. `usageLimitReturn` keeps the model the agent
left, and the agent goes back to it when its hold ends. A model that the user or an agent picks
(`updateAgent` with a `model`, also from `update_profile`) drops the return, also when it is the backup
model that the agent already uses (#35001). The agent model pickers (chat header, agent settings,
dashboard) set `confirmsSelection` on `ProviderModelPicker`, so a click on the selected row sends the
current model, variant and effort again, with no account; such a user save keeps the account pin. The
usage-limit card (`leaveUsageLimit`) and the automatic moves keep the return. An effort that the user or an agent picks on the backup model, with no model in the
request, is also the effort that the agent goes back with, when its own model takes that effort
(#16007). Otherwise the agent goes back with the effort that it had before the move.

Each backup model can have its own effort (`AgentBackupModelChoice.reasoningEffort`). With no effort
saved, the backup follows the effort of the agent's own model. The move uses the backup's effort, else
the `usageLimitReturn` effort, else the agent's effort, and then the effort that the model takes. The
settings page shows each backup model in the model picker with its effort when the host advertises
`agent-backup-model-effort-v1`, and the usage-limit card uses the same effort.

An agent can also leave its own model before the limit. `AgentBackupModels.switchAtPercentLeft` (1 to 50,
"Switch at" on the settings page) applies only when the list is automatic. `LowUsageSwitch`
(`src/backend/agent/low-usage-switch.ts`) reads the kept usage reading (`ProviderRuntime.keptUsageWindows`).
When one window of the agent's own model has that percentage or less left, the next message runs on
the first ready backup:

- The check runs between turns, so one long turn can still reach the limit. The reading is refreshed
  at most every 4 minutes and by the usage that Claude and Codex push during a turn. The refresh uses
  the gate of [Usage read pacing](#usage-read-pacing), so it adds no request while a view polls, and a
  refused read waits from 5 minutes to an hour. Until then the check uses the last reading.
- A usage endpoint can answer with an older value than the last push. Usage does not go down in one
  window, so `LowUsageSwitch` keeps a window that was low as low until it resets (plus 30 seconds) or has
  more than 10 points above the percentage left. Other windows use the exact percentage. This memory
  does not survive a restart, so one early return is possible after it.
- The percentage applies only to the agent's own model, not to its backups. A backup can use the
  same quota.
- The return has the cause `low-usage`. The agent goes back when a reading has more left or when the
  low windows reset. When no backup is ready, it goes back early and uses what is left (`reserve-return`).
- With an account pool, the agent leaves only when each ready account of the pool is low.
  This is also true for an agent that is pinned to one account. That account counts too, also when
  the pool leaves it out. The return counts the same accounts.
- While its own model is low, the agent does not use that model as a backup, also when the saved order
  has it or has it on another account of the pool, and also when the agent left at the limit
  or after a provider error.
- A model that a person or an agent selects while its usage is low or not known yet stays, until its
  usage is above the percentage again, also when the account pool moves it to another account. This choice is in memory: a
  restart forgets it.
- One Claude reading keeps the own weekly window of each model in `AccountUsageLimit.modelWindows`, so
  no model needs a second request. Codex models with their own limit use the general reading.
- A joined server offers the setting with `agent-backup-switch-percent-v1`. The host keeps the saved
  percentage when a client without the capability saves the list.

Two holds move an agent:

- A plan usage limit holds the queue of every agent on that provider account and model until the
  reset. A usage reset that the user starts also ends it (see [Usage reset credits](#usage-reset-credits)).
- A provider error holds nothing. `TurnLifecycle` checks the turn's error with `classifyFailure`.
  The causes are `billing`, `provider_unavailable`, `rate_limit`, `authentication`, `network` and
  `timeout`. When the turn did no work yet (`!acted`) and the agent has a ready backup, the turn's
  messages go back to the queue and `UsageLimitGate.failed` passes over that model for 10 minutes.
  The next drain moves the agent, and the turn runs again on the backup with no error banner. The
  hold also ends when a turn on the model completes. A restart clears the holds, so the first drain
  after it goes back. An account error holds the model for every agent on that provider account: a
  limit, `billing`, `rate_limit`, `authentication`, a missing model or license, and an error with a
  reset time. An error of one turn (`TURN_FAILURE_CAUSES`: `provider_unavailable`,
  `provider_internal_error`, `network`, `timeout`, `invalid_request`, `empty_answer` and
  `provider_exited`) holds it only
  for the agent whose turn failed (#20140). Only a completed turn of that agent ends such a hold early,
  and `failedModels` does not list it, because that list has no agent. The optional `agentFailedModels`
  lists it with the agent, so the Backup models page of that agent only shows the model as skipped.
  After an `empty_answer` the note
  reads `status.agent.modelSwitchedForNoAnswer`. The return is marked `cause: "provider-error"`, so the notes read
  `model-switch:provider-error` and `model-switch:provider-error-ended`.
- `classifyFailure` reads an error that says that a quota is exhausted (`QUOTA_EXHAUSTED`, "quota exhausted"
  or "quota pool exhausted") as `usage_limit`, also when it has `RESOURCE_EXHAUSTED`. The agent then goes back
  only with proof, and started work continues on the backup in "Ask before switching" too. A plain
  `RESOURCE_EXHAUSTED` stays `rate_limit`, because Google also sends it for a short limit (#18999).
- A rate limit, or a Gemini usage limit that is not a plan limit, while each backup is held waits on a
  usage-limit hold with the `backupWait` mark. The
  switch away from it has the same two notes and shows the provider's error in the toast. Its return is
  marked `cause: "backup-wait"`: the agent goes back with the same proof as after a usage limit, because
  the provider can also use a rate limit error for a spent quota.

An agent on a lower backup also goes back up the order (#36171). When its own model is still held, its
current backup works, a message waits and no turn runs, `#higherBackupMove` moves it to the first higher
backup that is ready and that has the same proof as a return (`UsageLimitGate.higherBackupCheck`).
`usageLimitReturn` stays on the agent's own model, and the own model is always checked first. It
does not move an agent with "Ask before switching" on, an agent on a model outside the order, or an agent
whose Claude session still runs background work. It does not go back to a backup that failed for a
`billing` cause or a spent balance with no reset time until a turn on that backup completes, its usage
is reset or its sign-in changes (`UsageLimitGate.refused`). The same applies when a move up fails for
`authentication` or `model_not_found`, and for that agent only when it fails for `invalid_request`. After
another failed move up, the next one waits 20 minutes, then 40 and up to 4 hours, until a turn on that
backup completes. After an account error, all agents share this wait, and the agents that moved up before
it started do not make it longer. After another error, the wait is only for the agent that failed. These holds are not saved, so a restart allows one try. When a turn does not start or fails
right after a move up, also for a channel or a chat app, its messages go back to the queue under the same
rules as another failover, and the agent goes back down (`#leavesMoveUp` in `DrainScheduler`, `movedUp`
in `TurnLifecycle`). When the message cannot run again, the next message goes back down. In an account pool, the position in the order is the provider and the model, not the account,
and each ready account of a higher backup is a candidate. The chat note is `status.agent.modelReturnedWhenListed` when a turn or a
usage reading showed that the backup works, `status.agent.modelReturnedAfterError` when only the hold of a
provider error ended, or `status.agent.modelTriedAfterLimit` when the provider did not show that the limit
ended.

`ModelRecovery` (`src/backend/agent/model-recovery.ts`) decides when an agent goes back after a usage
limit or a spent balance. Only positive proof lets it go back:

- a turn on the model that started after the newest block and completed;
- a fresh usage reading of the model's group below 100 %;
- the reset time that the provider stated, after it passes, when no newer reading shows a full
  window;
- a user action: a usage reset, a new key or a new sign-in.

Google can refuse a Gemini (Antigravity) request while its usage still shows a small part of the
quota, for example 0.3 % (#35663). So after a limit, `refusedWindowReset` keeps the hold on an
Antigravity window that is 99 % used or more. The gate uses it for the 15 minute recheck and
`ModelRecovery` for the return read, also after a restart. A full window or the reset time that the
provider stated sets the end of the hold. When neither is known, the earliest reset of the nearly
full windows sets it. When that time passes, only a full window holds the model, so a nearly used
week does not hold it after a 5-hour limit ends.
The other providers use 100 %.

No reading, a failed reading and a timeout are not proof. The return read runs beside the backup's
work and never holds the queue; it waits up to 35 s. A provider with a usage reader is read again
after 5 and 10 minutes. When no reading comes, the agent goes back for one try after the hold, and
the note reads `status.agent.modelTriedAfterLimit`. A limit with no reset time holds the model for
10 minutes, then 20, 40 and up to 4 hours while the limit comes back with no proof between. A
reading of a full window also keeps the model out of the backup order of other agents until proof or
the try, also while the usage is read again; a missing reading alone does not. The state stays in memory, so after a restart the first return reads the usage
again and counts the restart as the start of a first 10 minute hold. The holds of the gate also stay
in memory: after a restart, held work runs once on the limited model before the limit holds it again.

A backup that a usage limit holds (a plan limit, or a provider error with `usageLimit`) is not
skipped for the full reset time that the provider stated, because that time can be too late (#31623).
When an agent leaves its model and such a backup comes first in the order,
`UsageLimitGate.mayTrial` lets the agent move to it for one try. A try comes at least 5 minutes after
the last request on that provider account and model, for all agents together, and only a real move
(`AgentService.#followUsageLimit`) takes it (`trialStarted`). In an account pool, a held member gets
the try only when no other member is ready. A try that works ends the hold through
`UsageLimitGate.completed`. A try that fails adds no `ModelRecovery` strike and keeps the hold end;
the agent goes on down the backup order. A spent balance, a refused sign-in, a model that the
provider does not offer, a missing license and a usage reading of a full window get no try.

The gate reads the usage when such a hold starts and every 15 minutes after a full reading, also when
the provider stated a reset time (#41624). The newest reading decides (`UsageLimitGate.#fullWindows`):
a full window stops the tries until its reset, and room permits them again. A failed, missing or kept
reading changes nothing, so a provider with no usage reading keeps the try after 5 minutes. A full
reading counts for one hour at most. Thus a provider that gives no newer reading, such as Gemini after
its idle stop, gets one try each hour and not no try until the stated reset.

A turn that wrote text or ran a tool continues on the backup after a usage limit, a
`CONTINUE_CAUSES` error (`turn-lifecycle.ts`) or OpenCode's `output-limit` error (`continuesAfterWork`,
#22756). After another provider error, it fails with its error, as with no backup.

Gemini starts a turn by itself when a background command ends, also when a usage limit refuses that turn.
`AcpAgentClient` ends such a turn as failed (`takeOwnReplyLimit`) and sends the turn that started the command
as `continues` on `openbot/usageLimit`, so the backup continues that request, as for Claude (#42021). It sends
`continues` only at a usage limit, because the same field decides when a self-started turn ends quietly.

The `model-switch-error` event has the optional field `returnsInMinutes` for the switch toast.
`UsageLimitGate.fixedReturnMinutes` gives it only for a new hold of the fixed 10 minutes, when the
agent goes back to the model that it left. A refused sign-in (also of another model on the same
account), a model that is not offered, a missing license, a spent balance, a usage limit, a reset
time from the provider and a hold that already runs give no time. A client gets no time from a host
without the field, and shows the toast without it.

Tasks, channel tasks, a refused `turn/start`, and a provider that fails to start do not fail over. A
message runs again at most once for each model that failed it, so a move that cannot happen shows
the error on the next failure; the check for a ready backup runs again when the turn ends.

On Windows and Linux a Workspace only agent skips each backup on a `confined-process` provider,
because the host cannot confine it (see `canConfineProcesses`). The Backup models page on desktop,
the web client and mobile marks such a backup "Does not work with Workspace only · skipped" and
does not offer it in "Add backup model". It reads the agent's access and the `workspaceOnlyUnavailable`
flag that `withWorkspaceOnlyLimit` puts on each model, so a host without
`workspace-only-process-limit-v1` shows no mark. A usage limit of Claude or Codex holds the queue, so
the chat shows the usage limit card: when each saved backup is skipped for Workspace only or is at its
limit, the card shows `chat.usageLimit.workspaceOnly`, also with no other model to offer. A limit that
comes as a turn error uses `AgentService.#blockedBackups`: the error is
`error.agent.backupModelsWorkspaceOnly` when a Workspace only skip is part of it, or
`error.agent.backupModelsAtLimit` otherwise.

Another provider error with no ready automatic backup keeps the provider's text and adds the reason in a
second paragraph (`withBackupNote` in `turn-lifecycle.ts`, keys `error.agent.backupNote*`): each backup is
at its limit or failed a short time ago, does not work with Workspace only, was still starting, did not
start several times in a row, needs a sign-in, or is not available (#41510). The chat row, a thread, a
routine run and a channel task show it. The chat alert shows it too, but the client cuts an alert at 300
characters. The work fails at once, as before. `#blockedBackups` uses the model of the run, so a thread or
a routine with its own model gets its own reason. The provider's text is never cut, because its end can be the
advice and a cut text has no translation: when the reason does not fit in `USER_ERROR_MESSAGE_LIMIT`, the
text gets the short `error.agent.backupNoteShort`.

There is no reason when no other backup is saved, the agent asks before it switches, or a backup is ready.
These texts also stay as they are: an `authentication` error, an external chat, a text that a client
replaces (longer than `USER_ERROR_MESSAGE_LIMIT`, or technical output), and the texts in `OWN_ADVICE_KEYS`,
which clients compare to show an action or other advice.

### Usage read pacing

Each desktop window, web tab and phone polls the plan usage every five minutes, and each poll reaches
the host. A usage endpoint allows few requests an hour for each login: Claude's is shared with Claude
Code and answers HTTP 429 for an hour or more when a client asks too often. So `UsageReadGate`
(`src/backend/agent/usage-read-gate.ts`) paces the reads of each provider's own sign-in in
`ProviderRuntime.usage`, and of each account after the first in `ProviderAccounts.usage`. One read runs
at a time; a request that comes during it waits and takes its reading. A reading answers for four
minutes, a little less than the poll, so one view still gets a new reading at each poll. After a failed
read, the next one waits 5 minutes, then 10, 20 and 40, up to an hour. Between reads and during the wait,
the last reading stays on the rail, also when one of its windows has reset.
**Refresh usage** in the usage panel does not wait for the four minutes. `ProviderRuntime.readUsageNow`
reads the provider of that panel section, with all its accounts, when the last reading is at least one minute
old. The minute is on the host, so more clicks, windows and members do not add reads, and Claude Code
answers from its own copy during that time. A refresh also reads an idle provider, but it does not end the wait
after a failure: then the panel says that the usage could not be read and keeps the last reading. It names a failure
only for an account that the panel can show: a member does not hear about an account that no agent visible to
them uses. A joined
server offers it with `usage-refresh-v1` (`POST /v1/usage/refresh`); without it, the button asks for the kept
reading as before. When Claude answers HTTP 429, Claude Code can return its last answer, up to an hour old,
without a sign of it, so OpenBot takes it as a new reading.

When a Claude read fails, Claude Code answers `rate_limits: null` with no reason, but it writes the reason in its
debug log. So the usage read starts Claude Code with `debugFile` on a private file in `claude-usage-log/` of
the state folder (`src/backend/claude-usage-log.ts`), takes only the line "Failed to load usage data" and
deletes the file. The limit then has `readFailedCause`: `connection`, `rateLimited` (HTTP 429) or `refused`
(HTTP 401 or 403). The text of the log never goes to a client or a log. The line is not a contract of
Claude Code: when it is missing or not known, the limit has only `readFailed`. For example,
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` stops the request with no error line. Unlike `readFailedReason`, the
cause does not replace a last reading that is still valid.

A sign-in with a token from `claude setup-token` cannot read the plan usage: Claude Code answers
`rate_limits_available: false`. Each reply still has the 5-hour and weekly limits (`unifiedWindows` in
`rate_limit_event`), and `applyPushedUsage` gives them to the account that sent the reply. An empty read keeps
these limits until one of the windows resets. Then the account has no usage until its next reply.

An expired sign-in token that the reader finds in the provider's own file (Kimi) sends no request, so it starts no
wait, also not from the refresh or the reading before it: the first read after the CLI renewed the token gets the usage. **Refresh usage** still says that the
usage could not be read while the token is expired.

When ChatGPT refuses a read because of the sign-in, `ProviderRuntime.#checkRefusedSignIn` asks the Codex that runs
to renew it (`account/read` with `refreshToken: true`), because that process still lists an account whose sign-in
ended. The state changes only when Codex then lists no account, or says that the sign-in was refused. A renewal that
works, a server error and a 403 change nothing. A new Codex process can give the same refusal as an error of its first
`account/read` in place of an empty account, so a start reads both as no sign-in (`codexRefusedSignIn`). OpenBot never sends the refresh token itself. For the first account, the old reading goes away at once and
Codex starts again when its work ends (`#leaveEndedSignIn`). A restart that fails is tried again at the next refused
read. When the new process still lists the account, its own refused read ends the sign-in with no other start, so
there is no restart loop; with added accounts the row then stays without numbers. The new process finds no
sign-in, so ChatGPT asks for one, or only the first row is signed out when there are added accounts. An added account
is signed out at once (`#signedOutByUsageRead`). `scripts/codex-ended-sign-in-e2e.ts` checks this with a fake Codex
(#42025).

A window that resets after the last read starts a read before the four minutes end, but not during the
wait after a failure; a window that had already reset when the provider sent the reading does not.

A read outside the poll of the provider's own sign-in, with the dock's model, also counts: when Codex
starts, its reading replaces the kept one and the next poll does not read again. The read after a usage
limit has no model, so for a provider whose limits depend on the model it resets the gate, and the next
poll reads. These reads, and the reads of a usage reset, are not paced. A credential change, another
login, a sign-out, turning the provider off or a new key resets the gate and forgets the kept reading and
reset credits, so the next poll reads at once and no view shows the old login's reading; a read that
started before the reset does not set the next read time. For Gemini (`retriesUsageAfterRecovery` in
`src/backend/provider-drivers.ts`), a start of its own CLI and a wake of the computer, after the network
check, also end the wait after a failed read, so the next poll reads again; the kept reading stays, and a
read that started before does not set the wait again. For Claude and Codex (`retriesUsageAfterWake`), only the
wake ends the wait, for the provider's own sign-in and for each account after the first: a read that failed
because the network was not back yet does not hold the usage (#42076). A start of their CLI keeps the wait, which
protects their per-login usage endpoint. An account after the first whose read failed stays in the usage with
`readFailed` when it has no valid reading, as the provider's own sign-in does. An account check or a usage reset of an
account after the first also counts as a read.

An account after the first whose check failed for a reason other than its sign-in, for example because the
provider could not be reached at the start of OpenBot, also stays in the usage with `readFailed`
(`#noteFailedCheck` in `ProviderAccounts`). Agents do not use it until a check passes. OpenBot checks it again by
itself after 1, 2 and 4 minutes, then each 5 minutes (`#retryFailedCheck`), until the provider answers or refuses
the sign-in. The account keeps its failed state during such a check, so the server settings do not flicker (#46940).
**Refresh usage** checks it again, at most once a minute for each account, and waits for the check. A wake of the
computer also checks it again, after the network check (#43799). An account that is signed out, or that uses a key with no
plan usage, does not get this row.

A usage-limit hold reads the usage of its own account and model. When no agent process of that account runs,
`ProviderRuntime.usage` (first account) and `ProviderAccounts.usageFor` (each account after the first) start
the provider for this one read and stop it; a key account with a plan reads over HTTP. `PacedUsageReads`
shares one such read for four minutes for each account and model. A failed read gives no reading, so the
hold stays; the kept reading of the rail is not proof that a limit started or ended (#37671). A Gemini
account after the first (`usageLeavesSession`) still uses the kept reading.

The values follow t3code (one refresh in five minutes for each host, one at a time) and openusage (5
minutes, doubling up to an hour). CodexBar and openusage first wait for `Retry-After`; the Claude Agent
SDK and the Codex app-server do not give OpenBot that header, so the gate uses only the doubling.
`scripts/usage-read-pacing-e2e.ts` checks the gate with a fake Codex.

A change of the provider's variables also ends the usage-limit holds of all its accounts
(`AgentService.providerSpawnSettingsChanged`), because the variables can name another address or account.
The holds end only after the provider process is replaced, so no held message starts on the old one. If
the provider refuses again, the hold starts again.

### Usage reset credits

Codex can give an account usage reset credits: one restores the spent usage limits of the account at
once (issue #2859). `account/rateLimits/read` counts them in `rateLimitResetCredits.availableCount`,
and `account/rateLimitResetCredit/consume` spends one; both are stable Codex app-server methods since
0.156.0. `ProviderRuntime.#refreshUsage` keeps the count of each client with its usage reading.
`usageResets` reads the provider's own sign-in again while its process runs, and keeps the last count
while it is released; an account after the first uses the reading that the dock keeps (see
[Usage read pacing](#usage-read-pacing)). An account whose reading has no count is left out. `resetUsage` sends the consume with a new
`idempotencyKey` for each reset the user asks for, through the running client, an agent's process or a
short one in the account's folder. Then it reads the account's usage again and sends `usage-changed`.
After the answer `reset`, or `nothingToReset` (no limit of the account is spent), `AgentService` calls
`UsageLimitGate.accountReset`, which ends each limit of that account, so its held agents start again. Other providers have no credits: `resetUsage` refuses them.

Settings > Providers shows **Reset usage** in the ⋯ menu of a connected account that has a credit.
The confirmation names the credits left, and the answer shows under the accounts. A joined server
uses the optional `provider-usage-reset-v1` routes (see [Admin capabilities](servers.md#admin-capabilities)).

### Work on credits

A ChatGPT plan can have credits: when a plan window is spent, Codex keeps taking turns and spends
them (issues #4013 and #6046). The `rateLimits` snapshot of `account/rateLimits/read` holds
`credits: { hasCredits, unlimited, balance }` for the `codex` bucket; a model's own bucket has `null`.
`decodeRateLimitCredits` (`src/backend/protocol.ts`) keeps only whether credits remain
(`hasCredits || unlimited`), and `normalizeAccountUsage` puts it in `AccountUsageLimit.creditsAvailable`.
A full reading with `null` sets `false`. An `account/rateLimits/updated` push with `null` keeps the
last value, as Codex's own view does. OpenBot does not show the balance, and it does not read
`ordinaryUsageAllowed`: a turn still goes to Codex, and Codex decides if it uses credits.

`spentUsageWindow` (`packages/team-client/src/plan-limits.ts`) gives `onCredits` for such an account.
Then the composer shows **Using credits** in place of **Usage limit reached**, with the plan reset
time, and the model picker and the iPhone agent screen do not mark the model as stopped. A notice
closed while on credits shows again when the credits run out.

The released usage routes and the `usage-changed` event of the Team API send only `id`, `primary` and
`secondary`. A joined server reads the flag with the optional `usage-credits-v1` route (see
[Admin capabilities](servers.md#admin-capabilities)) each time it reads usage, and `withUsageCredits`
adds it. A limit from an event has no flag, so `keepUsageCredits` keeps the last one. When the flag of
a client's own quota changes, `ProviderRuntime.#noteCredits` sends `usage-credits-changed`, an event
with no data that only `usage-credits-v1` peers get, and the client reads the usage again. A host
without the capability gives no flag, and the client shows **Usage limit reached** as before.

### Extra account usage for members

The released usage route and `usage-changed` send a member only the usage of each provider's own
sign-in. The account list and the usage of the other accounts stay on admin routes. The optional
protocol 10 route `member-account-usage-v1` (`POST /v1/usage/accounts/list`,
`src/main/team-api/route-member-account-usage.ts`) gives a member the usage of the other accounts
that the agents visible to them can use: the account of each agent, its next account, and for a
provider with a pool, each account that the pool does not leave out. It sends no account label or
email. `provider-account-usage-v1` adds the usage groups, the third window and the read failure to it,
as on the admin route. The desktop, the web client and the phone add these limits to the sign-in usage, and
`usageLimitAccounts` names them "Account 1", "Account 2" in the order of the limits, the provider's own
sign-in first. A client reads it each time it reads the sign-in usage: at start and at the usual
interval. A member's agent list carries no account, so a moved agent shows its new account at the next
read. A host without the capability gives the sign-in usage as before.

### How many accounts a provider keeps

A provider keeps up to 100 accounts, the default account included (`MAX_PROVIDER_ACCOUNTS`).
`ProviderAccountStore` refuses the next account with `error.provider.accountLimit`. The released
codecs of `provider-accounts-v1`, `provider-account-models-v1`, `provider-account-pool-v1` and
`provider-usage-reset-v1` read at most 10 accounts of one provider, and they are frozen. Two protocol 10
capabilities make these lists, and the `leftOut` list of a pool update, longer when both peers send them:
`provider-many-accounts-v1`
([`provider-many-accounts-v1.ts`](../../packages/contracts/src/team-protocol/provider-many-accounts-v1.ts))
lets them hold 20 accounts, and `provider-many-accounts-v2`
([`provider-many-accounts-v2.ts`](../../packages/contracts/src/team-protocol/provider-many-accounts-v2.ts))
lets them hold 100. The rows keep their frozen shapes. `peerProviderAccountLimit` gives the limit of a
peer from its capabilities.

| Peer | Rule |
| --- | --- |
| Client with `provider-many-accounts-v2` | Reads and sends lists of up to 100 accounts of one provider. Settings allows 100 accounts. |
| Client with only `provider-many-accounts-v1` | Works while each provider has 20 accounts or fewer. When a list would hold more, or an add would make the 21st account, the host refuses it with 409 `error.team.providerAccountListNeedsUpdate` before it changes anything. |
| Client with neither | Works while each provider has 10 accounts or fewer. When a list would hold more, or a sign-in, a code sign-in, a key, a saved Claude API key or a relay sign-in would add the 11th account, the host refuses it with 409 `error.team.providerAccountListNeedsUpdate` before it changes anything (`requireProviderAccountsFit` in [`route-provider-accounts.ts`](../../src/main/team-api/route-provider-accounts.ts)). |
| Current client, host without `provider-many-accounts-v2` | Settings allows 20 accounts when the host has `provider-many-accounts-v1`, and 10 when it has neither. The host keeps its own limit. |
| Older app on the same computer | Does not delete or change an account file with more accounts than its limit: its store reads the `accounts` list without a limit, and opens the file read-only if a pool leaves out more accounts than its limit (10 or 20). But its preload decoder refuses an agent status with more accounts of one provider than its limit ("Invalid agent status response."), so that app cannot show agent status until it is updated again. |

Run `bun run test:provider-many-accounts` to check the limits through the Team API and the account store.

### Usage of extra accounts on a joined server

A joined client reads the usage of the default accounts from `/v1/agents/usage`, and the usage of
every account from `POST /v1/admin/providers/accounts/usage`. The released codec of that route
(`provider-accounts-v1`) keeps only `id`, `accountId`, `primary` and `secondary` of each limit, and the
released `usage-tertiary-v1`, `usage-groups-v1`, `usage-read-failed-v1` and `usage-read-failed-reason-v1`
apply only to the agent usage routes. The protocol 10 capability `provider-account-usage-v1`
([`provider-account-usage-v1.ts`](../../packages/contracts/src/team-protocol/provider-account-usage-v1.ts))
adds `tertiary`, `groups`, `readFailed` and `readFailedReason` to each limit of the accounts route,
in the order of the agent usage route. The frozen codec keeps the order of the limits and their
`accountId`, so each limit gets the fields of the host's limit at the same index. The host sends a
value only when it is valid, and
`readFailedReason` only with `readFailed`. The client refuses a malformed value, and a
`readFailedReason` without `readFailed`. It drops a reason that it does not know and keeps the
read failure, as the agent usage route does. `readFailedCause` goes with `readFailedReason` on both routes
and in the event; a client that does not know the field or the value drops it. A peer without the capability gets the frozen shape. The
side-route option `providerAccountUsage` is `"send"` on the host and `"receive"` on the clients.
`team-api-routes-e2e` checks both directions and protocol 9.

### How the account pool picks an account

A provider with a pool (`pools[provider]` in `provider-accounts.json`) gives each agent turn an account
from the pool. `ProviderAccountPool.strategy` selects how
([`provider-account-pool.ts`](../../src/backend/agent/provider-account-pool.ts)):

- **Fill first** (`fillFirst`, the default, not written to the file): `pickPoolAccount` keeps all
  agents on the open account whose longest window resets first. The next account starts only when the
  first one is near its limit (85% of a window of 24 hours or less, 95% of a longer window).
- **Spread** (`spread`): `pickSpreadPoolAccount` gives each open account a share: the room left
  (the smallest `100 - buffer - used` of its windows) divided by the agents on it, plus one. An
  account with no usage reading gets the mean room of the read accounts, or 50 when no account has a
  reading. A new agent goes to the account with the largest share. An agent with an account stays on
  it until another account has a share 1.25 times larger, so agents do not move at each reading.

A ChatGPT account with a known Free plan (`PoolCandidate.freePlan`) is open to both strategies only when no
paid account is open, because Codex gives its `image_gen` tool only to a paid plan. An account with an
unknown plan counts as paid. The plan comes from `account/read` and Codex's `account/updated`. When a
Codex client runs on a Free plan or an API key, the turn carries an `<openbot_picture_access>` note
(`codexPictureAccessNote`), so the agent can say why the tool is missing. The finish check gets the same fact
(`FinishCheckInput.picturesNeedPaidPlan`), so it does not continue a turn that waits for the choice of the user. A turn that no person
started (`openBotNoPersonWaits`: a routine, a workflow or another agent) does not get the note, so it keeps the
normal rule of `openbot.generate_image`.

The pool moves an agent only when a message waits, so an idle agent can stay on a spent account.
`AgentService.#agentsWithPoolRoom` tells the clients that its next message still runs: a ready member that is
below 100% has room. An agent that keeps its pinned account has room only when that account has room.

An account that an agent names with `update_profile` or `create_agent` is the agent's `pinnedAccountId`, and the
pool does not move the agent while that account is ready. The account also keeps the agent while its check runs,
for example after a start, so a message in that time goes to it at once (`AgentService.#accountCheckRuns`, #46954).
This is also true for a pinned account that the pool leaves out. When the agent's process cannot start on that
account, for example because the account is signed out, the message goes back in the queue and runs on another ready
account of the pool (`startsDuringAccountCheck` in `DrainScheduler`). A usage limit, a failed check or a sign-out lets
the pool move the agent, and the move ends the pin. A choice of a person in the app makes no pin, because the app shows
the pool as one choice.

When no account is open, both strategies use the least used account. `setPool` keeps the strategy
when an update gives none, so a pool change from a client without the strategy keeps Spread. Turning
the pool off deletes the entry and its strategy. An older app on the same computer ignores the
`strategy` key and uses Fill first; its next pool write drops the key.

A joined server reads and sets the strategy through the protocol 10 capability
`provider-account-pool-strategy-v1`
([`provider-account-pool-strategy-v1.ts`](../../packages/contracts/src/team-protocol/provider-account-pool-strategy-v1.ts)).
The frozen `provider-account-pool-v1` rows keep their shape, and the client merges the strategy list
into them (`withProviderAccountPoolStrategies`). An update when the pool is off does nothing. A client
sends the strategy only after the v1 pool update, and only to a host with the capability; Settings
hides the choice for a host without it.

The pool entry of the model picker lists the shared models and the own models of each connected
member (`ProviderAccountStatus.models`), for example the Claude models of an Antigravity account. A
pooled turn goes only to a member that lists its model: `#readyPoolMembers` keeps a member only when
`#modelChoiceReady` finds the model in that account's list. When a person or an agent selects a model
that the current account does not list and gives no account, the update check
(`AgentService.#poolAccountForModel`) puts the agent on a ready member that lists it, or, when none is
ready, on a member that lists it, where the agent waits at that limit. The local status marks the pool
with `accountModels`. A joined client sets it only for a host with the protocol 10 capability
`provider-account-pool-models-v1`, because an older host refuses these models for a pooled agent.

When an admin removes an account that a running turn uses, the account stays until the turn ends
(`status.provider.accountRemovesAfterTurn`). Then OpenBot moves its agents to other accounts and
removes it. A restart before the turn ends cancels the removal.

### Missed history of an added Codex account

After the providers start, `BootRecovery.backfillProviderHistory` reads the turns that OpenBot missed. The
active session uses the client of the agent's account. A saved session does not name its account, so for each
retired Codex session OpenBot looks for the session file in the Codex home of each account
(`readCodexSessionFiles`: `sessions/YYYY/MM/DD` and `archived_sessions`, plain or `.zst`), once for each pass
(#42175).

- The default account reads each session that it has, also when a copy is in another home.
- An added account reads its sessions after that, one account at a time
  (`ProviderRuntime.withAccountHistoryClient`). It uses the running process of an agent on that account, or
  starts one process and stops it after the read. Removal of the account, a new API key and turning Codex off
  stop it too, also while it starts.
- A session that no home has, or that only two or more added homes have, is not read. Codex would search its
  whole sessions folder for it. Its import does not become complete.
- When the default home cannot be read, the default account gets the read, as for a session that it has.

### Account code sign-in

An account after the first of Codex, Grok or Claude can also sign in with a code (`accountCodeSignIn` in the
descriptor, `accounts.codeSignIn` in `provider-drivers.ts`). The browser sign-in of a second account
is not always possible, for example when the browser stays signed in to the first account.
`ProviderAccounts.connectWithCode` runs the CLI's device sign-in
(`codex login --device-auth`, `grok login --device-auth`) in the home folder of the account and gives
the page and the code; the person types the code on any device. The client reads
`codeSignInStatus` until the sign-in ends. A new account whose sign-in fails, expires or is
cancelled is removed. This computer always has it. A joined server offers it with
`provider-account-code-v1` (start, submit, status, cancel; owner or admin), and the desktop and the web
client hide "Add account with code" and "Log in with code" on a host that does not have it.

Claude has a `paste` sign-in (`claude auth login --claudeai`): the page shows a code after the
sign-in, the person pastes it into the dialog, and `ProviderAccounts.submitCode` types it into the
CLI. The code is a credential: it goes to the CLI's stdin only, and no reply or log line has it. As
for Claude's own sign-in, only a Linux computer can run it (`pasteCodeSignInSupported`), so the
clients offer it for Claude only there: on this computer by its platform, and on a joined server by
`providers-v3`, which only a host that can run a pasted code advertises. Mobile
does not offer it yet: the phone signs an account in on the page that the host relays.

An added Gemini account signs in with the same `agy acp --login` link and code as the default
account (`ANTIGRAVITY_ACCOUNT_CODE_SIGN_IN`, piped input, so it runs on every platform). This
computer offers it on Linux and Windows. A host on any platform advertises the
`antigravity-account-code-sign-in-v1` marker (Team API v10) with the providers admin, and the
desktop with a joined server, the web client and mobile then show "Add account with code" and
"Log in with code" for Gemini through the released `provider-account-code-v1` routes. A host before
the marker has the same sign-in (since v0.79.0), but a client cannot know it, so the clients hide the
action there (#27061). When the CLI cannot open a browser on the host ("No browser is available here" or
"couldn't open a web browser"), the ACP sign-in fails with `error.provider.geminiNoBrowserUseCode`.
When the browser sign-in of an account comes from another device, the host stops before it opens a
page and names the code action: `error.provider.geminiOtherDeviceAccount` ("Add account with code")
for a new account, `error.provider.geminiOtherDeviceUseCode` ("Log in with code") for an account
that is already added.

### One login in two accounts

An added account cannot take the login of another account (`#loginHolder` in
`src/backend/agent/provider-accounts.ts`). When a ChatGPT account signs in again with such a login,
OpenBot stops its idle agent processes, signs its folder out and keeps the refusal text on the account
until a new sign-in or a restart. A later check refuses the login again if the sign-out failed. A row
that already had the login of the own sign-in can renew it. The own sign-in keeps such a login: the Codex CLI in the
terminal uses it too, and its agents continue to work. While a connected added account has the same
email and workspace, the row of the own sign-in shows `status.provider.codexAccountShared`
(`#sharedLoginText`). OpenBot sees a `codex login` in a terminal when it reads the own account again.
The usage popover, the usage card in a chat and the plan limits of the phone join the two rows into one
row of the own sign-in, which names the added account (`joinSharedLoginRows` in
`packages/team-client/src/plan-limits.ts`). The row shows the latest reading: the one with
the most windows that did not reset yet, then the one with the least left. When the reset times of the two
readings differ by more than 5 minutes, the readings are of two allowances: the two rows stay, and the added
account names the own sign-in. A live reading ignores a window that reset already. A saved usage card joins
the rows only when all its reset times match, because the logins can change after the card. The row has the
name of the account that the pool uses. Settings > Providers always shows both accounts.
`read_usage` lists both accounts and gives the added account `sharesQuotaWith`. They find the row from
the released status text (`sharedLoginAccountId` in `packages/team-client/src/plan-limits.ts`), because the
protocol 10 capability list of the web client is full. A host before v0.96.2 does not send the text, so
its clients show no note. The account pool and the account choice of an agent keep the two accounts separate.
`scripts/provider-account-sign-in-again-e2e.ts` covers both.

### Disconnect the own sign-in

Settings > Providers shows **Disconnect** in the ⋯ menu of the connected own sign-in of Claude,
Codex, Grok, Muse, Cursor, Devin, GitHub Copilot, Mistral and Gemini (issue #3487). Claude also shows it
when its own sign-in ended and an API key is saved. Claude and Codex have an `accounts.signOut` command
(`claude auth logout`, `codex logout`), which also signs out an account folder before its removal.
Grok, Muse, Cursor, Devin, GitHub Copilot, Mistral and Gemini have a driver `signOut` (`grok logout`, `muse logout`,
`cursor-agent logout`, `devin auth logout`, the ACP `logout` method of `copilot --acp` and of
`antigravity acp`, and the `_auth/signOut` extension method of `vibe-acp`)
for the own sign-in only. Gemini's `logout` deletes the token file of the default Gemini home, as a
Reconnect does; it does not revoke the token at Google. A Gemini account after the first has no
sign-out: **Remove account** deletes its folder. Muse offers it only with no OpenBot key saved: the key
keeps Muse connected, and the key dialog removes it. This computer reads that from `apiKeyInUse`; a
client of a joined server reads the key status of the host, and shows no Disconnect until it has it.
Cline and Pi have no sign-out command.
`ProviderRuntime.signOutProvider` refuses while the provider runs a turn, cancels a
sign-in, and runs that command with no home variable, so it signs out the user's own home folder.
On this computer a terminal CLI shares that folder and the macOS keychain item, so it signs out too;
the confirmation says so. Gemini is the exception: OpenBot keeps its sign-in in a token file of
its own (`ANTIGRAVITY_ENV`), so a terminal Gemini CLI keeps its sign-in, and the confirmation says so. Then OpenBot stops the client and reports the provider signed out, as a
Gemini Reconnect does. A failed sign-out keeps the client and shows its reason. Agents keep the own
sign-in and wait for a Reconnect. The accounts after the first and their folders stay, but they
need the connected CLI, so they wait too. A joined server uses the optional `provider-sign-out-v1`
route.

## Provider settings and the ACP registry

`AgentClient` remains the provider boundary. ACP session ownership, history replay, and turn
completion stay together. Boolean and select settings can include grouped choices. The client
processes configuration notifications while idle. Model and reasoning continue to use their
existing fields. Permission, access, and approval settings remain under OpenBot controls: the agent's
Permissions level decides them, not an ACP setting.

Additional overrides are stored in validated agent JSON, by provider identity. A custom ACP
identity includes its custom agent ID. Saved overrides are separate from the current descriptors
and effective values. Missing choices remain saved and have a reset action. Changes made during
a turn apply before the next turn. Reset has a durable refresh marker, so restart cannot restore
the old provider value. No SQL migration is required.

The ACP registry uses `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`.
Registry installation records are separate from saved custom-agent configuration. Native and npm
distributions use staged installation and published integrity data. A `uvx` entry requires `uvx`
on the host. A `.tar.bz2` entry, such as Goose, requires `bzip2` on a Linux host, because GNU `tar`
starts it; `scripts/hosting/packages.txt` installs it on servers. Other archive types, such as
`.tar.xz`, are refused before the download. An ACP initialization check runs before activation.
Failed or cancelled preparation keeps the previous command. Removal stops the idle ACP runtime and
removes managed files only; it keeps saved agent IDs, settings, secrets, workspaces, and conversations. Manual commands remain
available. Installation always targets the selected host.

## Pi

Pi uses its native `--mode rpc` interface. It does not use an ACP wrapper. Requests have IDs;
`agent_settled` completes a turn. A successful `prompt` response only accepts the prompt. Cancellation
clears queued work before abort. Session paths and the active conversation branch are preserved.
Models come from the running CLI. A small extension uses Pi's `registerMcpServer` interface to
register configured MCP servers and OpenBot tools. Pi hashes a tool name that is longer than 64
characters, and `tool_search` cannot find a hashed name, so the server names are short
(`piMcpServerName`, `openbot_` and 8 hex characters). Secrets are supplied through process state,
not copied into the extension source. A Workspace only Pi runs in a sandbox that its MCP servers
would inherit, so OpenBot starts each stdio server itself (`mcp-stdio-relay.ts`) and registers it
in Pi as a Streamable HTTP server on 127.0.0.1, with a bearer token. Each Pi session has its
own process of the server, and the process stops with that session or with the thread. The Access
setting does not limit MCP servers, as for Claude and Codex (#6191).

The stdio relay remembers the answers to `initialize` and to the first page of each list
(`mcp-stdio-lists.ts`), in memory only and for at most 60 minutes. A new session of an equal server gets
these answers with no process. The server starts at the first request that the relay cannot answer,
usually the first tool call. The relay then compares the lists and sends `list_changed` when one is
different. Two servers are equal when the command, arguments, environment, folder, client capabilities, and
the size and date of the program and of each file in the arguments are equal. A change in a file that
the program imports is not visible to the relay: the old list stays until the first call, the time
limit, or a check of the server in the settings (`inspectMcpServer`), which deletes all remembered answers.
A server that sends a request or a notification before its first call, that has more than one page of
tools, or that has no tools always starts with the session.

A Claude chat that opens again gets older answers too, and the relay starts that server at once (#45449). For an
HTTP server, also behind the sign-in proxy, `RememberedMcpSession` (`mcp-http-lists.ts`) gives the remembered
answers and connects in the background. A call waits for the server. A failed connection deletes the answers and
shows the alert. A sign-in, a saved server or a check deletes all answers. A routine run waits for the real server.

Pi reads its input only after the `session_start` handlers of its extensions end
([earendil-works/pi#12147](https://github.com/earendil-works/pi/issues/12147)). A user extension that
waits for a dialog in that handler never gets an answer, and Pi exits with code 0. So each Pi that
loads user extensions also loads `pi-startup-dialogs.ts` before them. While Pi does not read its input,
this extension answers each dialog as cancelled. It stops after 100 dialogs, so an extension that asks
again without end cannot keep Pi busy. Later dialogs go to the user as before.

Pi's `abort` waits for the end of the turn, and a dialog of an extension that passes no signal keeps the
turn open. So Stop sends `abort` first, then answers the open dialogs of the turn as cancelled. With the
other order, the model could start one more step. OpenBot also cancels up to 100 dialogs that open after
Stop and shows no card for them. Later ones go to the user, so an extension that asks again without end
cannot keep Pi busy. `scripts/pi-steer-e2e.ts` tests this.

Command Code refuses a request with no session ID (`session_id_required`). For a custom endpoint on a
`commandcode.ai` host, `pi-custom-endpoints.ts` registers a `CommandCode-Session-Id` header with a
placeholder, and the `before_provider_headers` hook of the extension replaces it with the ID of the Pi
session. The placeholder limits the header to that endpoint, because the hook event does not name the
endpoint. A header that the user saved stays. Pi's own `sendSessionAffinityHeaders` is not enough: Pi
sends no session ID when it compacts
([earendil-works/pi#10022](https://github.com/earendil-works/pi/issues/10022)).
`scripts/custom-provider-pi-harness-e2e.ts` tests this.

Managed Pi archives come from official GitHub releases and use the published SHA-256 digest.
Sign-in opens Pi in a host terminal. Close Pi after sign-in to refresh models in OpenBot.
Remote clients must complete sign-in on the host. There is no separate Pi account screen.

## Inception

Inception is a provider of its own that runs on Pi's managed CLI. Its driver sets `cliProvider: "pi"`,
so it resolves Pi's downloaded binary and has no runtime or download of its own. After a Pi update, a
running Inception process restarts on the new binary when its turns end. Connect and Reconnect on the
row open the key dialog, and the composer's sign-in opens the Providers settings, because a key is the
only sign-in. The key is stored as the `inception` API key. `pi-key-providers.ts` writes a key-free extension that
calls `pi.registerProvider("inception", …)` with the Mercury models; the key is in the process
environment and a `globalThis` slot, because Pi runs extensions again on `switch_session`. The
Inception client lists only the `inception` models, with bare ids such as `mercury-3`. The Pi client
does not load this extension, so it keeps only the user's own `inception` models. Without a key the provider has no models and asks for a key. Team API v8 carries Inception; peers
below v8 do not see it.

## DeepSeek

DeepSeek works as Inception does: a provider of its own on Pi's managed CLI (`cliProvider: "pi"`),
with a key as its only sign-in (`KEY_ONLY_PROVIDERS` in contracts). The key is stored as the
`deepseek` API key. Pi has a built-in `deepseek` provider, so the extension from
`pi-key-providers.ts` calls `pi.registerProvider("deepseek", ...)` with the key and no models. A
registration with only the key keeps Pi's DeepSeek models, endpoint and thinking levels (checked in
Pi 1.4.0), so OpenBot keeps no DeepSeek model list. Pi prefers a `deepseek` key in its own
`auth.json` to the registered `apiKey`, so the extension also sets the `Authorization` header,
which replaces either key. A 401 or a 402 from a key provider shows a text about the saved key or
the account balance (`#failureText` in `pi-client.ts`). The DeepSeek client lists only the `deepseek`
models, with bare ids such as `deepseek-v4-pro`. The Pi client loads no key extension, so it keeps
the user's own `deepseek` models, for example from `DEEPSEEK_API_KEY` in Pi's environment.
Peers see DeepSeek from v8, as Inception.

## OpenRouter

OpenRouter works as DeepSeek does: a key-only provider on Pi's managed CLI. The key is stored as the
`openrouter` API key. Pi has a built-in `openrouter` provider with OpenRouter's model list (401 models
in Pi 1.1.0 and 1.4.0), so the extension registers only the key and the `Authorization` header, and
OpenBot keeps no OpenRouter model list. Pi sends some models to OpenRouter's Anthropic Messages
endpoint and the others to its chat completions endpoint; both read the header. On the Anthropic
Messages endpoint Pi also sends the key from its own `auth.json` as `x-api-key`, so the extension sets
that header to the OpenBot key too (checked in Pi 1.4.0 with a local server). Pi's own
`/api/models/user` request still uses a key from `auth.json` when the user saved one there; it reads
the model list and sends no turn content. Model ids keep
OpenRouter's `<lab>/<model>` form, such as `anthropic/claude-opus-5.5`, and the client passes them to
Pi unchanged. The catalog drops the aliases that start with `~`, such as
`~anthropic/claude-sonnet-latest`, because `isAgentModel` refuses that character, and the default is
`anthropic/claude-sonnet-5.5`. The model picker groups the models by lab (`openRouterLab` in
`provider-model-options.ts`) and marks the `:free` models as free. A 402 means the account has no
credits. Peers see OpenRouter from v8, as Inception.

### OpenRouter, DeepSeek and Mistral spend

These three report usage but keep `reportsUsage: false`, because that flag also changes how a turn
error and a queue hold work. `showsAccountUsage` adds them to the usage rail and the phone only, and a
usage read for one agent, which the queue hold uses, gives no limits for them.

`api-key-usage.ts` sends the saved key to its own provider, with no redirect. OpenRouter answers
`GET /api/v1/key` with the budget that stops requests first and the spend of this month.
`GET /api/v1/credits` gives the balance, but only for some keys, so a refusal leaves out the balance.
DeepSeek answers `GET /user/balance` with one balance for each currency and no spend. OpenBot does not
add currencies together. A refused key shows no usage, and a failed read shows "Could not read usage",
never a zero amount.

OpenBot does not read the Mistral key. `mistral-usage.ts` opens a Vibe session with no app servers,
calls `_account/read` and closes the session. Vibe asks `/v1/billing/budget` itself. The answer has the
used part of the monthly Vibe allowance, and the weekly part from newer Vibe versions. An account with
no allowance, or with no permission to see it, shows no usage.

Amounts are in `money` of an `AccountUsageLimit`. Only an owner or an admin with `usage-money-v1`
gets them from a host. All other peers get the percentages, and no row that has only an amount.

### OpenRouter speed tiers

Some OpenRouter models have faster endpoints that cost more per token. A request selects one with
`service_tier`: `fast` (OpenRouter's `priority` endpoints) or `ultrafast`. When the faster endpoint
cannot serve the request, OpenRouter falls back to a slower tier and bills the tier that served it.
OpenRouter's per-model endpoint list is the only list that names the tier of an endpoint, and it has
no bulk filter. `openrouter-service-tiers.ts` reads the public ZDR endpoint list
(`https://openrouter.ai/api/v1/endpoints/zdr`) in one request, with no key and no user data. It keeps
the result for one hour, waits at most 5 s, and keeps the last result when the read fails; it reads
again after 5 minutes. Only one read runs at a time, and it skips an entry that it cannot decode. It reads
the list while Pi lists the models, also when the runtime lists the models again while it runs (`relistWhileRunning`), so a failed read does not stay until the next start. A model gets `serviceTiers` `fast`, and also `ultrafast` when it
has one, only when it has a `priority` endpoint in that list. A model whose fast endpoint is not in
that list shows no speed. The catalog maps them with `serviceTierFields`, so the desktop, web and mobile
pickers and `agent-speed-v1` show Speed as for Codex and Claude, with no protocol change.

The drain scheduler sends `serviceTier` in each OpenRouter `turn/start`: `fast`, `ultrafast`, or `null`
for the standard speed, a model with no tiers, or a model that is not in the list. `PiAgentClient` writes the tier to a
`service-tier` file in the key extension folder of the thread, or removes the file for `null`. The
OpenRouter key extension reads that file in `before_provider_request` for each request and adds
`service_tier`, also for compaction and subagent requests of that thread. Pi 1.10.0 has no tier
support of its own.

### OpenRouter tool-only models

Some OpenRouter models only return a tool call and never write text, such as ScaleDown Toolcall
(#32991). They cannot answer the user or summarize a chat: Pi sends its compaction summary with no
tools, so the model refuses it with HTTP 400. `openrouter-tool-only-models.ts` reads the public model
list (`https://openrouter.ai/api/v1/models`) with no key and no user data, with the same timeout,
one-hour cache and 5-minute retry as the speed tiers (`openrouter-public-list.ts`), and keeps the last result when the read fails.
Only the first read waits, and each caller waits for it; a later read answers from the cache and refreshes
it in the background, so a picker never waits on the network again.
A model is tool-only when its `supported_parameters` has `tools` and nothing else except `tool_choice`
and `max_tokens`. Each text model with tools in the list also has a sampling, seed or reasoning parameter.
`ModelVisibility` leaves a tool-only model out of the desktop, web and mobile pickers, the backup
model choices and the Models settings list, unless an agent uses it as its model, its return model
or a backup, so no agent changes model. A settings save does not store a hidden tool-only model as
turned off. A failed read hides nothing. When the summary of a compaction
that OpenBot asked for gets an HTTP 400 that says that the request needs tools, the chat shows `error.provider.piSummaryRefused`, and the log
keeps the redacted provider text. The text tells the user to choose another model or start a new chat.
Another HTTP 400, such as a low credit balance, keeps the text of the provider.
`scripts/team-api-routes-e2e.ts` checks the model lists, and `scripts/pi-compaction-no-op-e2e.ts` checks the text.

## Muse

Muse uses the official `@muse-code/sdk` to run `muse serve` over MSP. The SDK is pinned to `1.4.2`;
newer SDK versions must meet the three-day dependency rule before adoption. The native integration
supplies `sessionMcp`, preserves native session identity, and reads durable items to recover missed
events before completion. A cached model list does not prove authentication. Connect starts the
`muse serve` device sign-in and opens its page, because `muse login` with no terminal never opens
it; an explicit Meta API key uses OpenBot's encrypted credential store. The account check asks a
short-lived `muse serve` host, which gets the same key, for the experimental `account/read`. The
session host does not opt in to experimental MSP, so its strict event decoders see no experimental
variants. A Muse CLI without `account/read` stays "not verified" and keeps running.

Muse profile generation fails before the CLI starts. The pinned native host still starts inherited
MCP servers with `--disable-shell`, `--disable-write`, empty hooks, and session `mcpServers: {}`.
It cannot meet the tool-free profile requirement. Generate the profile with another provider,
then select Muse for the agent. For the same reason, workflow model steps and AI conditions do not
offer Muse models (`providerRunsToolless` in `packages/contracts/src/agent-providers.ts`), and a
saved step that names Muse fails with `error.workflow.providerNoSteps` before a client starts. A channel
with a Muse lead routes on a member's model, or the lead takes the message (see `agents.md`). The
local echo test and synthetic MCP marker record this limit in
`.openbot-build/muse-check/profile-mcp.mjs` and `profile-mcp-report.json`; this is not a live model
authentication test.

Managed Muse downloads use the official stable-channel manifest and artifact SHA-256 values.
The CLI remains an optional download, outside the OpenBot package. OpenBot does not overwrite
provider account files or run upstream self-updaters against managed installations. Both Pi and
Muse use the existing process confinement boundary. Workspace-only mode fails closed on hosts
without confinement support.

Meta's model API refuses the full request when one tool schema refers back to itself. Before a chat
opens, `McpToolCheck` thus reads the tool list of each app. It leaves out only the tools with a loop, and a
notice names them (#34920). `mcp-tool-filter-relay.ts` removes these tools from `tools/list` answers on
`127.0.0.1`, for one session. A local (stdio) app with such a tool also gets `mcp-stdio-relay.ts` in front:
OpenBot starts it in the session folder, with the short environment that Muse gives its apps and in the
sandbox of a Workspace only agent. Both relays stop with the session. An app with no other tools is held
back, and so is an app that does not send its tool list in 15 seconds, when no loop was found until then.
Muse 1.5.1 and later also leave out such tools, but not a loop through `$anchor` or `$id`.

## Protocol compatibility

Team API v7 adds Pi and Muse provider values. Released v1–v6 adapters remain unchanged. Older
clients do not receive providers they cannot decode. Custom agents already named `pi` or `muse`
remain valid; the names are reserved only for new custom-agent creation.

Optional `providers-v5` routes include the new runtimes and write-only provider keys.
`agent-session-settings-v1` adds read, set, reset, and an agent-ID-only invalidation event.
`acp-registry-v1` adds registry administration. `custom-agents-v1` lists, adds, replaces and removes
the host's custom agents with the parsers and change service of the local Settings; the trial start
and the usage answers stay local. Each administrative route checks the host role; clients hide
unsupported controls. MCP-over-ACP transport is outside this change.

## Local context indication

The desktop uses the shared context design from PR #1786. Optional `contextStates` on the local
runtime snapshot carries numeric context use and the latest compaction state. Released Team
adapters omit this field. Remote web and mobile clients retain their current contracts.

The snapshot includes only active personal provider sessions. Reset, session replacement and
provider changes remove the old indication. A provider change publishes a runtime snapshot before
the next turn, so retired counts do not remain on screen. Execution-thread data does not enter
personal chat.

Optional `threadContextStates` carries the same state for the active provider session of each open
side thread, keyed by its `threadId`. The side thread's message box shows it. It is local only, as
`contextStates` is, and `fitRuntimeSnapshot` drops it first. A `handoff` provider cannot replace the
session of a side thread, so its `autoCompactAt` is null there.
Codex uses `tokenUsage.last.totalTokens` and its reported `modelContextWindow`. After each thread
start or resume, the Codex client reads `model_auto_compact_token_limit` with `config/read` for the
thread's `cwd`. When the limit counts the whole context (scope `total` or no scope), the
`autoCompactAt` of that thread is the smaller of OpenBot's own compaction point ("Compact chats at",
at most 0.8 of the window) and `limit / modelContextWindow`. Another scope, or a failed read, gives
OpenBot's own point. Codex sends the saved token usage of a resumed thread before it answers the read,
so the client sends `openbot/auto-compact-limit` when the read ends, and the meter keeps the last known
limit until then. The limit changes only the meter, not when OpenBot compacts. Claude reads the
SDK `getContextUsage({ detail: "summary" })` result after a turn. This uses the previous response
and local estimates; it avoids full per-category token-count requests. The read runs outside the
stream consumer, has a two-second deadline, and cannot block the next turn. Old or unsupported
reports stay absent. Claude counts carry an estimate flag, which the context ring and popover
display. The same result also gives the category rows. `claude-context-categories.ts` maps the row
names to the fixed `AGENT_CONTEXT_CATEGORIES` ids, moves tool calls and results out of the messages
row with `messageBreakdown`, and puts the rest of the total in `other`. Deferred tool rows, the
free space and the compaction buffer are not in the total, so they are left out. Only the ids and
counts leave the adapter: no row name, file path, tool or server name. Other providers give a
total only, so the popover shows no breakdown for them. Native `status` and `compact_boundary` events drive Claude's compaction notice. Claude's
`post_tokens` counts messages without the system prompt and tools, so its compaction marker omits
the token comparison. Later local estimates do not restore that comparison.

The progress percentage is an estimate based on elapsed time and the preceding compaction duration
in this process. It never proves completion. Terminal provider events control success and failure.
The latest marker and timing are runtime state, not new saved conversation messages. A provider
summary is not copied into this state.

`agent:compact-context` asks for a compaction now, below the threshold too. The popover offers it
when `autoCompactAt` is set, which means that OpenBot compacts the thread (`events`, `request` or
`handoff`). It refuses while a turn, a queued message or a session start needs the session. It is
local only: the Team API has no route, and a joined server's agent shows no ring.
`agent:tasks:compact-context` does the same for one open side thread. It refuses while the thread
has an active turn or delivery, or while its session compacts or waits after a refused start.
