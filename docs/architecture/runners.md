# Runners

A **runner** is a second computer of the same owner that runs the provider CLI for the agents of a
**home** computer. The home keeps `openbot.db`: chats, memories, routines and channels. So all agents
use one knowledge base, on each computer that they run on. A runner is a normal OpenBot server that
a home added. Only the owner can add and use it.

```text
home (desktop app)                         runner (any OpenBot server of the owner)
AgentService, openbot.db                   RunnerHost
RunnerService ── SSH tunnel, else WebRTC ► provider CLI, shell, git
OpenBot tools (MCP over stdio of the CLI)  its own provider sign-in
```

## Choose the computer

`RunnerStore` (`openbot-runners-v1.json` in the user data) holds the homes that use this computer, the
runner of each agent, the own choice of a thread, and the runner of each provider session. The main chat sets the runner of
the agent, and its threads, routines and channels follow. A thread can have its own computer.
There is no database migration. `RunnerService.placed` puts `runnerId` on the agent of a run;
`runnerId` is never in `agent_json`. A thread with no own choice uses the runner of the agent.
A change is refused while the agent works or starts work. A message that waits for an offline runner does
not block it. One agent can work in a chat on a runner and in another chat at home at the same time.
The end of one process affects only the chats on that computer. The next turn starts a new provider session with
the usual history handoff, because a CLI session stays on the computer that made it.

An offline runner fails the message with a clear error. OpenBot never runs it elsewhere.

## Start and stream the CLI

`ProviderRuntime` keeps one client for each agent and runner. Its `ProcessLaunch` is
`runnerProcessLaunch` (`src/backend/runners/runner-link.ts`): it starts the CLI with
`/v1/runner/process/start`, reads output with a long poll, and writes input with sequence numbers.
Each part of the input and output has a sequence number, so nothing is lost or doubled.

- The runner selects its own executable. The home sends only the provider ID and arguments.
- The runner uses its own sign-in. `runnerVariables` sends only a short list of CLI settings, and never a
  name that looks like a token, a key, a folder or an address.
- `/v1/runner/sessions/forget` deletes the Claude history of chats that the user deleted. The home saves the list in
  `openbot-runners-v1.json` first, and sends it again about each minute until the runner did it.
- `/v1/runner/process/waits` checks in the Codex session file of the runner which commands Codex waits for.
  Stop ends only those, and a server that Codex left running stays.
- Files that the CLI gets by path from the home, such as Claude settings, go as text and are deleted at the exit.
- `RunnerPaths` changes the OpenBot root in each JSON line, in both directions.
- Connected apps (MCP servers) are not sent, because they hold tokens. The agent finds their
  tools and schemas with `openbot.tool_search` (`appTools`) and runs them at home with `openbot.tool_call`. The browser also stays at home. An agent on a runner
  has no Computer Use.

Claude and Codex are supported. Each other provider gives an error that names the two.

## A run outlives the link and the home

The runner owns the run. `ProcessJournal` writes each input and output line of a CLI to
`.launch/<process>/journal` on the runner (mode 0700). It keeps the start of the process and each turn
that the home did not read to its end, and deletes the rest. The folder goes a few minutes after the process ends, or after 24 hours
when the home did not read the end.

- **Lost link:** the home tries again for 24 hours, at once when the runner comes back, and shows
  that the work continues there. The stall checks of the clients wait. A stop ends at home after 5
  seconds, and the runner gets it later.
- **Home quits, crashes or sleeps:** the CLI keeps running. A process with an open or unread turn
  stays for 24 hours without a reader, an idle one for 10 minutes. A home that sleeps longer than that
  drops the ended idle process without an error, and the next message starts a new one. When the agent calls an OpenBot
  tool, it waits for the home.
- **Home starts again:** `/v1/runner/open` lists the runs of an older home run. `BootRecovery` asks
  `RunnerService.outlook` for each unfinished message:
  - `waits`: the runner is offline. The message stays open and is checked again every 5 seconds.
  - `continues`: the message goes back to the queue and is sent again with the same ID. `RunAttach`
    knows that ID from the journal. It does not send the message to the CLI, but answers from the
    journal and then follows the live output. So the CLI never gets a message twice.
    The ID of a Claude note can name messages that Claude had not read yet, which the replay does not
    know. Home keeps the ID of the saved note (`isSameClaudeNote`), so the note shows one time.
  - `ended`: the process is gone, or the chat moved to another computer. The usual recovery applies.
- **Tool calls:** a call that the runner had sent to the old home, with no answer, gets an "uncertain
  result" error, because it can have taken effect. A call that was not sent goes to the new home.
- **Unwanted runs:** about each minute, the home ends the runs that no message waits for.

Channel messages do not continue after a restart of the home. They use the usual recovery.

## SSH

The home can reach a runner over SSH, in addition to WebRTC. SSH does not need Signal, TURN or the
account service, so it is the better way to a VPS. `RunnerComputers.request` selects the way for each
attempt: the tunnel when it is up, else WebRTC. Processes and sequence numbers do not depend on the
way, so a run moves between them in the middle of a turn.

The home repeats a request while the link is lost. It does not repeat a request that the runner refused, or whose
answer it cannot read (`RunnerAnswerInvalid`): the run ends and the chat shows the problem. A fault of the WebRTC
channel itself, such as a gap in the events, is a lost link.

- **Door** (`src/main/runner-door.ts`): a listener on `127.0.0.1` of the runner that serves only the
  runner routes. The owner gets its port and a token over the Team API (`/v1/runner/door`). The runner
  keeps only the hash of the token. A door ends when the runner is off or has another owner, and a runner that
  is off opens none. To find which server an SSH address is, the owner can get a trial token for 2 minutes. It is
  only in memory, and it only proves which server answers.
- **Tunnel** (`src/main/runner-ssh/ssh-tunnel.ts`): the `ssh` program of the computer with
  `LocalForward` and keepalive. Forwards from the SSH settings of the user can fail without an effect on it. It checks the door when the
  computer wakes and when nothing arrives: after 1 second for a request, 3 seconds for a wait for output, and 10 seconds with no
  work. With no answer in 2 seconds the connection closes, and its requests continue over WebRTC. A slow link and an upload get more
  time, 15 seconds at most, so a busy connection stays. It opens again after 0.25 seconds. Each failed try doubles the wait, with a
  random part, to 5 minutes at most. A wake, or a runner that comes online, starts a try at once. When the computer
  refuses the sign-in, home does not try again by itself, because many failed sign-ins can lock the user out. Server Settings > Sharing shows the problem and "Try again" (`runners.retrySsh`). A start of the app tries one
  time. A key agent that refuses, for example because it is locked, is not a refused sign-in. Another program can take the port, so the home never sends
  the token: the door proves that it knows the token, and the home signs each request with it. A proof names the port
  and the start of the door, so another program cannot use it at the real door. A signature covers the body and
  a nonce that the door accepts once, so nobody can send a captured request again. The door also signs each answer with
  the nonce of its request, and the home refuses an answer with no valid proof. After a failed request the tunnel
  stays closed until the door proves itself again, and after a pause of 1 second the home asks for that proof
  before it sends a request. The remote command is `cat` (`findstr` on Windows with
  its default shell), so `ssh`
  ends when the home app dies.
- **Sign-in**: the SSH keys, agent and settings of the user, with `BatchMode`. OpenBot asks for no
  password. The errors say what to do in a terminal.
- **Host key** (`ssh-host-keys.ts`): the known hosts of the user come first. When the key is unknown or changed there, home uses the
  public host keys that the runner reads from its own `/etc/ssh` and sends in the door answer. This answer comes over the encrypted
  server connection, so it proves the key better than a user who compares fingerprints. The keys go to files of OpenBot, never to the
  known hosts of the user. When no runner of the account has the key, `runners.addOverSsh` returns `unknownHost` with the fingerprint,
  and the user selects "Trust and connect" one time. OpenBot asks there, because an installation sends a server claim.
  A trusted key stays with the saved connection when the runner gets a new door. SSH never forwards the key agent or the
  display of the home computer.
- **Add** (`ServerSharingSection.tsx`): Server Settings > Sharing has the computers that the owner added.
  "Add computer" opens a dialog with the IP address, username and port. The address field (`SshAddressField.tsx`) opens a list of the known addresses. `ssh-hosts.ts` reads the suggestions from
  `~/.ssh/config` and `known_hosts`; they stay on this computer. `runners.addOverSsh` with `install: false` looks for a server of
  the account at that address and connects it. When there is none, it only reports that OpenBot is not installed or
  not signed in, and changes nothing there. The user can then start the install.
- **List:** `RunnerStore.added` keeps the computers that the owner added or removed. A computer of the account that already is a
  runner is added at the first look; the others show only in the dialog, under "From your account". There is
  no switch: the runner keeps the ID of each home that added it (`/v1/runner/use`) and serves only those homes. `runners.add` adds the
  home over the server connection, with no SSH. `runners.remove` closes SSH, deletes the name and icon, sends each agent and chat back
  home, and takes the home off the runner, which ends its processes there. Another home keeps the runner. It is refused while an agent
  works there. An offline runner hears it when it is back, and an added runner that lost its data is added again (`RunnerService.states`).
  Each computer shows its way: SSH, a direct connection or the relay (`RunnerSummary.connection`).
- **Map** (`RunnerMap.tsx`): this computer is in the middle, because runners do not connect to each other. Each line shows the way
  of one computer. It uses the lines and the card of the server links map.
- **Names and icons** (`RunnerLookEditor.tsx`): the owner can give each computer, also this one, a name and an
  icon: one of the 20 in `RUNNER_ICONS`, or an image that the app makes 128 px wide or smaller (32 KB of text at most).
  `RunnerStore` keeps them on the home computer, and `RunnerService` uses the name everywhere: the picker, the errors, the
  instructions of the agent and the names of conflict copies. The other computer does not get them. Clients
  of the home read them with `/v1/runners/looks`. Only the home app changes them, because its settings hold the list.
- **Install** (`ssh-install.ts`): "New server on another computer" can run
  `scripts/install-server.sh` over SSH, as root or with `sudo -n`. The one-time server claim goes in the
  input, never in an argument. OpenBot then finds the new server, adds it as a runner and connects.
  OpenBot first tries the servers of the account at that address. A computer that is already one of them is only
  connected.

`openbot-runner-ssh-v1.json` keeps the address and the encrypted token of each server. SSH is on the
desktop app only, because it uses the SSH keys of that computer.

## Copy the files

`FolderSync` copies `Agents/<id>` of the agent and `Shared` before each turn, about each 10 seconds
during it, before a tool call that names a file, and at its end. It compares both sides
with the hashes of the last copy (`runner-sync/`):

- One side changed: that side wins. Both changed: the home file keeps its name, and the other becomes
  `name (from <runner>).ext`.
- A delete at home first copies the file to `runner-recovery/<day>`, for 30 days. When one side has no
  files at all, OpenBot deletes nothing and starts a new record, so a copy that stops in the middle also deletes nothing.
- A `.git` folder moves as one unit and in one direction. The direction is saved before the first file, so a copy that
  stopped in the middle continues the same way. It moves only when no chat of the agent works on that runner (in
  `Shared`: no chat of any agent), and not while it has a lock file. When both sides
  changed it, home wins and the runner's files go to its recovery folder. Git objects go first and are removed last. Files of the same stage go 16 at a time. When
  a file does not arrive, the branches and the old objects stay as they are until the next copy.
- One file that cannot be read or written does not stop the others. OpenBot tries it again at the next copy, and shows a
  problem in the chat when a file does not arrive in two copies. Only a refusal stops the copy. When the link is lost during
  a turn, the copy waits and continues with the same piece, so an agent does not start with old files and the result files
  are at home when the turn ends. A write or a delete that is repeated because its answer was lost changes nothing.
- **Big files** come only when the agent asks. A file over 20 MB that is not on the runner gets a marker there: a small text file
  with `.not-copied` after its name. Markers never go home. In a Git project the limit is 100 MB, so that an agent does not commit
  the marker of a smaller file. The agent learns of these files in three ways: the marker, a rule in its instructions, and a list
  in the turn (`<openbot_big_files>`), which `TurnContext` sends when it is new or changed. The list is read before each turn, because
  Codex keeps the instructions of an open chat. `openbot.read_agent` with only a path brings the file. When the copy takes more than
  45 seconds, the tool says how much arrived and the agent calls it again. After that the file is copied like the others. A new file
  over 100 MB on the runner stays there, and the chat shows it. The limit for one file is 4 GB.
- Two runners can copy the same folder at the same time. `SyncFolder` checks and replaces a file as one step, so the
  second version becomes a conflict copy. `FolderSync` lets one runner at a time copy the repositories of a folder and
  makes a new plan when another runner brought work home. A runner waits 10 seconds at most and then tries at the next copy.
- A repository with a file that OpenBot does not copy (a link, or a pack over 100 MB) is not copied at all, because a
  part of it is a broken repository. It counts as a file that did not arrive.
- The execute permission of a file is copied too. Windows has none, so a file from Windows keeps the permission that it
  has on the other side. A change keeps the other permissions of the file, and only its owner can read a new file.
- Not copied: `Shared/Data` (SQLite), `Shared/Transfers` (an attachment goes when a prompt names it),
  excluded folders, links, `node_modules`, virtual environments, caches and files over 4 GB.
- `openbot.delegate_task` starts its subagent at home, so an agent on a runner gets a refusal, except with
  `tools: false`.
- Folders that the user added to an agent stay at home. An agent on a runner does not get them, and its instructions
  say so.
- An attachment goes before its prompt and waits for a lost link. When the runner refuses it, the chat shows
  a problem until the next message.

An agent gets a file of another agent with `openbot.read_agent` and `path`. On another runner, it gets a copy in
`Shared/Transfers/agent-files/<agent ID>`, which is not copied back. Only a Full access agent can,
and only for the agents that the people who asked can use.

## Wire

`runner-v1` (`packages/contracts/src/team-protocol/runner-v1.ts`, `runner-choices-v1.ts`) is one
host-only capability for the process, file, choice and switch routes. The protocol 10 list was full,
so the host no longer sends `stopped-notice-turn-v1`; no client in the support window reads it.

A runner uses its own AI sign-in. For Claude, the runner adds the sign-in part of its own `~/.claude/settings.json`
(gateway address, token, key helper) to the settings of the process, in a file that only its owner can read. The home never
gets it.

Turns on a runner do not hold an update or a restart of the CLI at home. Usage limits and sign-in failures of a runner
belong to that runner. A limit at home does not hold or move an
agent whose chat is on a runner, and backup models do not apply there. Its instructions name the
shell commands of the runner, and leave out the command that lets a local script wake the agent, because it
reaches only the home computer. A turn that Claude starts by itself after background work
also counts for the runner. The check that waits while this computer is offline leaves out chats on a runner.

When a chat changes computer, home saves the commands of the old Codex session for the new one, and archives the old
session on the computer that has it. When no Codex runs there, the archive waits until one starts.

## Limits

- The home must be a desktop app: a headless server has no connection to other servers.
- The phone app has no picker yet. A chat with a runner works from the phone.
- A home and a runner that is hosted by OpenBot use the same routes; the runner must not sleep.

- OpenBot installs itself over SSH only on Linux with systemd. Another computer needs OpenBot first; then
  connect SSH in its server settings.
- A runner that restarts, or a CLI that crashes there, ends its turns, as at home. When the home also
  restarted, it sends the message again one time.

`bun run test:runner` runs four scripts with real processes: the file copy and the link, the runs that
outlive the home, the agent service with chats on two computers, and SSH with a real `sshd` on the
loopback address.
