# Computer Use and remote desktop

## Read selected text aloud

Turn on Read selected text aloud in Settings > Read aloud. Select text in an app and click
the speaker. The pop-up expands to show a waveform and a Stop reading button.
While the model starts or prepares the next part, dots move along the waveform. When you hear the
speech, the waveform follows its volume. The pop-up contracts and closes when reading
stops. If you use Reduce Motion, the size changes without an animation.
You can scroll, move a window, select other text or switch apps or workspaces while OpenBot reads
the original text. The player stays in place. Drag the waveform to move it. Close
hides the player for the rest of the reading. The shortcut can still stop it.

Click the gear to open Settings > Read aloud. The pop-up closes
and playback continues. You can change the shortcut, the voice model and its voice, and
set the speed from 0.75× to 2×. A speed change takes effect immediately. A change of the model
or the voice starts the current part again. A part can contain several short sentences.

The reader uses the same model list as the spoken replies in Voice settings: Pokka Mini, Pokka and
Supertonic 3 on this computer, and the ElevenLabs and xAI models. A local model is the default, also
when the chat uses a cloud model. The reader and the chat share the saved API keys, but not the
choice of the model.

`createSpeechDefaults` selects the default local model for the chat and the reader from the first
three preferred languages:

| Languages | Mac with Apple silicon | Other computers |
| --- | --- | --- |
| Pokka Mini reads all of them | Pokka Mini | Pokka Mini |
| Polish or another language that only Pokka adds | Pokka | Supertonic 3, if it reads the language |
| A first language that only Supertonic 3 reads | Supertonic 3 | Supertonic 3 |

A saved model does not change. A computer that has only the Supertonic 3 files when OpenBot starts
keeps Supertonic 3, so an update does not start a new download.

The local model stays in memory for 60 seconds after a reading, or for 10 minutes after 3 readings
in 10 minutes. Turn on **Keep the model loaded** to load it when OpenBot starts and to keep it in
memory while the reader is on. The switch is not shown for a cloud model.

While the reader is on, Settings > Keyboard also lists its shortcut.

The reader starts with the default local model and the speed and voices in Voice settings. When you change
a value, OpenBot saves the model, voices and speed on this computer for selected text only.
The controls do not change how OpenBot reads chat replies.

You can also press Option+Shift+R on Mac or Alt+Shift+R on Windows
and Linux to start or stop reading. OpenBot saves this setting on the computer. It works
with a local or joined workspace. The active server has no role in the request.

The main process checks selection ranges and bounds with macOS Accessibility or Windows
UI Automation. On macOS 27, the Accessibility page in Privacy & Security is named System & App
Protection Override. On X11 it checks for changes to the primary selection and for text formats.
The pop-up appears near the selection or the pointer. It does not take focus.
On desktops that cannot place a window above other apps, use the shortcut. Some apps
do not expose the selected text or its position.

`DesktopShortcut` registers each global shortcut. Only the main window can configure
`SelectionSpeech`, request audio for an active reading, send its volume or report its end.
Only the current pop-up can send its width or an action for the visible state. It can
start or stop reading, open settings, close or report that the pointer is on the visible part.
The pop-up window always has the size of the open player, so the page can animate the change of size.
The empty part of the window lets clicks through to the app below: on macOS the window ignores the
mouse until the pointer is on the visible part, and on Windows and X11 the window has a shape.
The page receives a state ID, the reading and closing states, the position of the small pop-up
inside the player and the volume from the speech meter. It never receives the selected text or audio.
The main window stops sending levels when the pop-up closes.

Only a click on Read aloud or the global shortcut starts a text request. For a click,
the main process checks that the selection still matches the pop-up. OpenBot does not
simulate Copy or read the regular clipboard. You can select up to 100,000 characters
(measured in UTF-16 code units). For a longer selection, OpenBot asks you to select less text.
OpenBot masks secrets and detects the language. With a local model, the reader stops and shows a
message if the model does not read the language. If the model is missing, OpenBot downloads and verifies it
before it sends the text to the main window. With a cloud model, the provider can read languages
that the local model does not know. If the API key is missing, the reader stops and shows a message.

OpenBot starts playback as soon as the first part is ready. It groups short sentences
and divides long ones at punctuation or spaces where possible. It prepares one part at
a time until it has about 12 seconds of playback in the queue at the selected speed.
OpenBot shortens the silence at the start and end of each part. At 2× speed, the model
uses the same five denoising steps as the start of a voice reply. OpenBot discards the
audio for each part after playback.

Each `selectionSpeech.speak` request must have the active reading ID. The main process uses
the selected model and voice and the detected language. `VoiceSpeechService.speakLocal` reads with
the local model. For a cloud model, the main process masks secrets in each part again and
`VoiceSpeechService.speakCloud` sends it to the provider. The API key stays in the main process:
`selectionSpeech.keys` tells the main window only if a key is saved. A model or voice
change cancels pending requests and assigns a new reading ID. The window discards
queued audio and uses the text that remains in memory.
The chat voice model and voice server settings have no effect on the reader.
Stop reading or a second shortcut press cancels pending speech. Editing a shortcut leaves
the current reading active. The app stops reading and checking the selection when the
computer sleeps or the feature is off. On macOS and Windows it also stops on screen lock.

Run `bun scripts/selection-speech-e2e.ts --allow-mutations` with the development app open.
The test selects a cloud model for the reader, checks that the page names the provider and that the
chat voice does not change. It also checks that Keep the model loaded is saved and is hidden for a
cloud model. It sends no text to a provider.
On a Mac, the test holds the reader shortcut and checks that the notice about it stays open
after a start. If both default shortcuts are free, add `--swap-shortcuts` to exchange the two global
shortcuts and check Reset all.
On a Mac with the local speech runtime, add `--mac-selection`.
The app needs Accessibility access. The test process needs permission
to send keyboard events. The test selects text in a separate test window. It checks the
pop-up, the waveform, the settings link, the shortcut, all stop controls, focus and the
clipboard change count. It scrolls the source, moves its window and changes the
selection while the original text plays. It changes the speed and voice during playback
and checks the saved choices after a reload. It starts and stops a 100,000-character selection, checks
that a longer selection does not play and reads a list of short lines to the end.
It mutes the test audio after the meter.
With `--cloud-replies`, the test selects ElevenLabs for replies. Use a development profile
without an ElevenLabs API key. The test restores the voice and shortcut settings and writes
`.openbot-build/selection-speech/report.json`.
Use `--service=test-client` for the joined desktop. The report then goes to
`.openbot-build/selection-speech-joined/report.json`.

Run `bun run test:voice-speech --fresh-model` to test the first download in a temporary
directory. The test changes the chat voice provider during the download and checks
that a second reading reuses the model.

## Ask about the screen

The desktop shortcut and menus start `ScreenAskWindowController` in the main process. It uses
`ScreenCapturer` to get one frame of the display under the pointer. This action does not start
the Computer Use driver or send input to the other app. Only the main frame of the current
selection window can take the image from the controller, and it can take it only once.
The selector uses native pixels for a frame of up to 8,847,360 pixels and a PNG up to 20 MiB.
Larger frames use the size limit of the screen capture tool.

The renderer finds flat areas and text lines in a smaller copy. A user can also draw, move, or
resize a rectangle. The renderer maps the rectangle to image pixels and rounds the edges inward.
The editor records marks in the coordinate system of the original picture. The preview and the
PNG use the same drawing code. Solid covers replace the pixels after the other marks. The thumbnail
comes from the finished PNG canvas. The first message includes the crop as a normal attachment.
Later questions use the same main chat without another capture.

The main renderer supplies the available agents and indicates which ones show their main chat.
When the Agent Dock can show the main chat on that display, it opens the chat. The dock uses
the attachment preview of the current server, including when you open the chat again.
An agent can appear in the dock for this chat without a change to the saved agents. A different
open chat, a side thread, a search result, or an unavailable dock keeps the reply in a floating
window. **Open main chat** shows the main thread in OpenBot.

The main renderer sends messages to the floating window from the first question onward. It uses
the delivery ID that the chat stores. If the main chat shows older messages, the renderer reads
the latest page separately. The main process checks the sender window and the chat target.
Closing the window ends the subscription. A server change closes the window and clears the draft.
A display change, screen lock, or sleep clears the draft and closes the window. If a send is in
progress, the window stays hidden until the send finishes. It then closes without opening the reply.
If the selector loses focus before the user presses Send, the window closes immediately. The main
process can restore only the question text for the same server and agent for 60 seconds.
If the selector loses focus during a send, the window stays hidden until delivery.
The desktop client uses the existing message and attachment operations on a joined server.

The default shortcut is Option+Space on Mac and Alt+Q on Windows and Linux.
The development app adds Shift to each default so that it can run alongside the installed app.

On a Mac, the first selection after Screen Recording access shows a centered card. It explains
which part of the screen the agent receives and lets the user change the shortcut. The user
can drag outside the card or choose **Select an area** to clear the center. The desktop profile records
that the card appeared only after the selector opens. A failed capture does not count.
The card stays hidden when the shortcut is off. Only the current selection window can
preview a shortcut. When it closes, the controller restores the workspace shortcut.
Settings > Keyboard uses the same recorder and device preferences as the other shortcuts.
The recorder pauses both global shortcuts while it listens for keys. The main process accepts
only supported keys and modifiers. It builds the Electron accelerator itself. The renderer
saves a new shortcut after successful registration. Turning it off keeps the selected keys.
If a default screen shortcut is in use, **Reset all** keeps the previous binding for that
action and resets the other shortcuts. The OpenBot icon in the Mac menu bar shows the active
shortcuts beside **Ask about the screen** and **Glide**.
Both menu actions work with their shortcut off. Area selection keeps the foreground app in place for capture.
When a remote user or an agent controls the computer, the stop actions stay at the top.

On macOS, Electron can register the same shortcut in several processes. Each OpenBot instance
therefore holds a nonblocking exclusive lock for its shortcut in the user’s temporary directory.
The empty file name contains a hash of the accelerator. The system releases the lock when the
file closes or the process exits. Other apps can still use the same shortcut on macOS.
Before OpenBot takes a shortcut, `mac-hotkey-probe.ts` reads the shortcuts that macOS itself uses, such
as the change of the input source, and refuses one that is in use.

macOS does not say when another app takes the shortcut after OpenBot. So on each press on a Mac that opens the
selection, `DesktopShortcut` releases its own shortcut, checks for another app, and registers the shortcut
again. When another app holds it, OpenBot keeps it released, sends `screen-ask:shortcut-taken`, and the
main window shows the notice that lets the user choose another shortcut. The press is handled after the
native callback returns, because Electron must not lose a shortcut inside its own callback.

Without Screen Recording access, a press of the shortcut opens System Settings and the help window only
once in each app run. Later presses do nothing until macOS reports access. The menus always open the help.

To check the crop and delivery, start `bun run dev:test-client` and select a test agent on the
local host. Run `bun scripts/screen-ask-e2e.ts --agent=<id> --allow-mutations` for the host.
Add `--service=test-client` to run it from the joined desktop. Each run sends two questions about
a generated calendar. It checks the dock preview, a drawn arrow, and all covered pixels in the saved image.
It also checks the cleanup of unused attachments after a retry and a rejected send.
It does not capture the desktop. The reports go to `.openbot-build/screen-ask-e2e/` and
`.openbot-build/screen-ask-joined-e2e/`.

### Glide

Glide answers questions, draws and controls apps. The desktop main process controls capture and
input on this computer. The active server runs the model step, including on a joined server.
See [Glide checks](../development-checks.md#glide-checks).

#### Launch and settings

The global shortcut, app menu and chat menu open the quick panel on the display under the pointer.
`GlideWorkspace` supplies the server ID and name, shortcut and settings. This mode needs no chat
agent. [Glide with a selection](#glide-with-a-selection) sends pictures to a specified agent.

On first use, the panel explains what Glide can hear, see and send. The microphone and screen
control are on by default. Both wait until the user selects **Start Glide**. The settings in
**Settings > Glide** apply independently. A user can type with the microphone off or speak with
screen access off. An invalid input mode mutes the microphone. An invalid screen setting disables
screen access.

`ScreenAskWindowController` checks the visible panel, session and active server before it accepts
a command. The main process accepts the saved **Share the screen** setting as approval. Without
saved approval, only the focused panel can request access. A native dialog identifies the display
and server. Cancel is the default.

**Close** ends the session, microphone capture and screen access immediately.
The session also ends when the screen locks, the computer sleeps, the active server changes or
loses Glide support, or the main window reloads or closes. Removal of a display or a change to the
size, scale or rotation of the active display ends the session. Glide also closes if the user
turns off **Share the screen** during screen access.

#### Screen access and capture

Glide captures the display on demand during a task. A model step, a target check or a check of
an action can require a new picture. There is no capture between tasks.

1. The main process checks screen access and records the panel position. After capture, it checks
   that the same session is active, the panel is visible and its position has not changed.
2. It masks the panel and clears the original frame. On Mac and Windows, content protection keeps
   the drawing window out of the picture.
3. For a model step, the desktop crops the picture if necessary and encodes a JPEG within the
   Team API size limit. An `inspect` step can request more detail in one area. Local checks can
   compare small areas before and after input. The desktop clears the pixel buffer after use.

“Switch display” moves the panel and drawing window and changes the display for capture and input.
Glide can also move to the display of an app that it opens or brings to the front.

“Only this app” locks Glide to the process ID of the app in front. The desktop crops the picture
for the model to the target window and checks the window again after capture. It limits input to
that app and blocks app launches, external links and display changes. “Unlock” ends the restriction.

With **Use signed-in browser profiles** on, Glide can request context for a Chromium browser in
front. The driver can supply the active URL and tab titles. For a page read, the client checks the
window and active tab and uses the Chrome DevTools Protocol through `cua-driver`. It masks saved
secrets in the page text before it sends the text to the model.

#### Speech and the queue

`ScreenAssistant` runs one request at a time. Up to 12 more requests can wait in memory on the
desktop. The renderer transcribes one recording at a time. With an open microphone, it continues
to listen during transcription and work. Chat voice input is muted while Glide listens.

For a spoken reference such as “here”, the main process reads the mouse position when speech ends.
The renderer supplies an utterance ID. The main process uses it to match the position to the
transcript. With screen access, the model can receive the point in picture coordinates. The client
excludes points behind the panel or outside the display.

New speech can revise a task. During a model decision, the client can cancel the decision and send
the new words with the request. During input, it finishes the step first. An explicit correction
replaces the task and clears the queue. A confirmation pauses the queue.

“Clear the queue” removes waiting requests. **Stop** cancels the task, pending speech and waiting
requests and ends the driver session. The client ignores late results. Stop cannot undo input
that the driver already sent.

#### Plans and input

For a supported local command, such as a scroll, zoom or Undo, the desktop can act without a
model. It checks the targets before it sends input. Otherwise, the client asks the model for one
decision. The prompt treats screen text and earlier output as untrusted data.

The model has no desktop tools. It can return a reply, a question or a plan. The main process
decodes the plan against a fixed schema and checks screen access before input. A plan can group
independent actions. If the next action depends on a change, Glide needs a new picture first.

- The client checks the target process, window, title and bounds. If the target changes, the
  client can discard the plan and ask for a new decision. It limits retries and stops after
  repeated inputs with no visible effect. A step that works gives the retries back, up to 6 for
  each request.
- When the driver refuses an action, `driverRefusal` decides if the input was sent, was possibly sent
  or was not sent. The model gets this and a fixed advice text, and never the text of the driver.
- After input, `#settle` compares small areas of the screen. Glide continues before the end of the
  planned wait when a large part changed and then stayed the same for 350 ms. It compares with a
  picture from just before the input, so a change while the model thinks does not count. It can pass
  the planned end only by the time of one picture.
- The client refuses password managers, terminals, System Settings and OpenBot as input targets.
  It then tells the user that it cannot control these apps and that the user must do the step.
  The prompt tells the model about these apps before it plans, and also when the front app is one
  of them. If the model still plans such a step, the model gets the reason and one more try for
  each request.
  It blocks system shortcuts and text that contains a secret. The `open` action accepts only
  HTTPS addresses without credentials. A system permission prompt requires the user to act.
- On Mac, the client can read buttons through Accessibility. It ignores incomplete trees.
  `bindButtons` matches a click to a button at the proposed point. Before a press,
  `matchingButton` checks the name, bounds and enabled state again. A stale token requires a fresh
  match. The client cannot use the old coordinates as a substitute.

#### Driver and pointer

`ScreenAssistantDesktop` sends input through `RemoteComputerUse` on this computer. The server ID
and `GLIDE_USAGE_ID` identify the Glide session separately from agent sessions. The local
`CuaDriverDaemonClient` connects to the action tap for that session over a Unix socket or a
Windows named pipe. `CuaDriverActionTap` observes calls and replies for the cursor and session
controls and forwards calls to the local driver. See [Computer Use](#computer-use).

On Mac, `visibleUncovered` permits background input to a window that stays visible while the user
works in another window. If the windows overlap and the target is covered, the check fails.
Plain clicks, drags and scrolls can leave the user's pointer in place. Model text and key input
use the foreground. A click with a modifier key moves the system pointer. Glide does not retry
a refused drag with the system pointer.

A successful driver call confirms delivery of the input. The client can check the visible result
with a new picture. The driver session ends after a short idle period or on Stop.

#### Confirmations

The model must separate preparation from a final action that sends, posts, pays, installs, shares
or permanently deletes. The main process also checks the request, summary, action and button name.
If the purpose of the step is unclear, it asks the model to clarify before it sends input. These
checks cannot identify the effect of every control in a third-party app.

The desktop holds one action with its target and a request ID for up to one minute. The user can
approve or refuse it with the panel buttons or by voice. Button approval requires focus. The
desktop recognizes short answers locally. For other answers, it can send the confirmation text
and the user's words to the model for a decision. Approval applies only to the held action.

Refusal, expiry or loss of screen access prevents the action. After approval, the client checks
the target and the relevant picture again. A change can require a new confirmation. The client
sends the approved input once. The next model step can only report the result.

#### Replies and drawings

The drawing window receives no mouse input or confirmation IDs. It shows replies and overlay
`marks` without changing the app document. The model can place a reply near a mark or at a point.
Without screen access, the model gets a virtual canvas with the approximate aspect ratio of the
display. It receives no screen picture.

`observeInk` reads complete marks and replies while the model answers. It applies the size limits
and masks secrets before display. A preview cannot send input or change drawing history. Only the
final answer commits the overlay. Stop or failure discards the preview. The user can remove the
last mark independently of edits in an app.

#### Drawing in an editor

In an editor such as Excalidraw, the model can return `edits` for shapes, paths and labels.
The client converts them to tool shortcuts, drags, clicks and text. It rejects mixed plans and
checks that the drawing area is clear of controls.

`EarlyDrawing` can start a complete edit while the model prepares the rest of the answer.
Each edit must pass the same checks as a final plan. If the final plan matches the edits already
sent, the client sends only the remaining edits. If they differ, it takes a new picture and asks
the model to continue from the visible result. Other app actions wait for the model decision.

The desktop compares the area of each edit before and after input. For missing parts, it asks
the model for one repair. A change of pixels cannot confirm the spelling of a label.

The client records the drawing before input so that `#undoDrawing` can also handle an interruption.
An immediate Undo uses the editor history and compares the affected areas with the original
picture. It stops when the drawing is gone, Undo is unavailable, the picture stops changing or
the input count limit is reached. Newer user edits come first in the editor history.

#### Model and prepared threads

`AgentService.screenAssistantStep` uses the default provider account on the active server. Usage
has the ID `openbot:glide`. The host can prepare an empty Codex or Claude thread without a prompt
or picture. `WarmGenerations` checks the model and settings before reuse. A task can reuse its
temporary thread for up to eight steps with the same `taskId`. Accounts do not share clients.

Automatic selection prefers available Claude, Codex and Gemini models in that order. The host can
try one other provider after an eligible failure, such as a usage limit, before it streams a
preview. An explicit model choice keeps the same provider. The speed applies only to Codex models
that support that tier. Ultrafast applies only to a model that the user chose and that has the tier.
Otherwise Glide runs at Fast. The client sends `ultrafast` only to a host with `glide-speed-v1`,
because an older host refuses the unknown field.

`ScreenProviderHealth` gives preference to other providers during these delays.

| Failure | Delay |
| --- | --- |
| Usage limit | Until reset, up to 30 minutes, or 5 minutes if the reset time is unknown |
| Sign-in, billing or missing model | 5 minutes |
| Overload, lost process or no answer | 1 minute |
| Network error or busy account during a step | No delay or change of provider |

OpenPanel events include session and request results, counts, timing and approved model identifiers.
They exclude requests, replies, audio, pictures, window titles, URLs and coordinates.

#### Joined servers

The client hides Glide when the host lacks `glide-v1`. The Team API checks the capability on
each request. An administrator can use Glide on an empty server. Other members need chat access
to at least one visible agent. The host checks access again before each preview event.

| POST route | Purpose |
| --- | --- |
| `/v1/screen-assistant/prepare` | Prepare an empty model thread without a prompt or picture. |
| `/v1/screen-assistant/step` | Request one decision with a prompt and an optional JPEG. |
| `/v1/screen-assistant/ink` | Request a decision with events for marks, editor edits and replies. |
| `/v1/screen-assistant/cancel` | Cancel a step by session and request ID. |

Only the requesting session receives the events. The client checks the server, request ID and
sequence number. It ignores late and duplicate events, validates the content and masks secrets
again. A `null` reply preview clears the early reply.

Stop or an interrupted request sends a cancellation. A closed connection or session also stops
the step. The host remembers an early cancellation so the matching step cannot start. A member
can run two steps at once. A third cancels the oldest. Cancelled steps return HTTP 409.

The host uses a temporary file for the picture during the step. The desktop retains control of
screen capture and input. A joined server needs no remote input grant for Glide.

### Glide with a selection

Only the focused selection window can start this mode. A native dialog shows the selected area,
agent and server. Cancel is the default. The area, solid covers and chat target stay fixed.
Hiding or closing the panel, a display change, screen lock, sleep or loss of the agent or server
ends the session. This mode grants no Computer Use permissions.

For each request, the main process checks the frame size and panel position. It copies only the
approved area, masks the covers and panel before IPC and clears the full frame. The renderer adds
the marks and sends the PNG and text to the agent's main chat, including on a joined server.

The panel uses delivery IDs to direct follow-ups and interruptions to this session. A follow-up
waits in the queue if the provider cannot change a running turn. Stop mutes the microphone,
cancels waiting requests and interrupts matching turns. Closing the panel leaves a running turn
active. Both panels handle “Close Glide” locally.

### Voice capture in Glide

In push-to-talk mode, the user holds the microphone button or the configured talk key.
On Mac and Windows, `watchTalkKey` reads the system key state while the quick panel is open.
The user can hold the key in another app or hold the global Glide shortcut to talk. Loss of
focus cancels a hold that started in the panel. A global hold continues until release.
On Linux, the global shortcut opens and closes Glide.

Windows and X11 send a global shortcut again and again while the user holds the keys. Without a
guard, Glide opened and closed many times in one press. `DesktopShortcut` counts a held shortcut one
time. On Windows, it reads the key state until the release. When it cannot read the key, which is always
the case on Linux, it ignores events for 700 ms after the press and for 120 ms after each repeat.

With an open microphone, an AudioWorklet supplies `voice-tap.ts` with up to 20 seconds of mono
audio at 16 kHz in memory. The local Silero detector checks for speech and can extend a turn for
quiet speech. If the detector is unavailable, the renderer uses loudness. Local dictation can
use the buffer for short commands. Longer requests use the regular recording.

**Settings > Voice** selects the dictation service. A cloud service can receive the audio.
The Glide model gets the transcript when a model step is necessary. With **Speak replies** on,
the selected read-aloud provider receives completed replies. New speech interrupts playback.

### Smart Turn

`smartTurn` is off by default. With an open microphone, the local transcription process can use
up to eight seconds of audio from the voice buffer to predict the end of a turn. New speech
invalidates a prediction. A high probability can end a turn early. The configured pause still
ends the turn if the model is busy or unavailable. The renderer ignores late answers.

Push to talk, manual dictation and provider live voice do not use Smart Turn.
`bun run voice:prepare-runtime` installs the pinned model beside ONNX Runtime. The transcription
process checks the file size and SHA-256 before use and clears the samples after a check.

## Computer Use

Computer Use is `cua-driver`, a third-party MIT binary, and OpenBot owns how it runs.
`cua-driver-runtime.ts` in the main process starts one long-lived `serve` daemon and holds it; each
provider CLI spawns its own short-lived `cua-driver mcp --socket` proxy against that daemon. All
screen capture, accessibility reads, and input posting happen inside the daemon, so the proxy's own
identity does not matter.

The daemon is spawned directly, and never through `open(1)` or `NSWorkspace`. macOS finds the
responsible process by walking up the launch chain, so a direct spawn puts OpenBot at the top of it
and the user grants Screen Recording and Accessibility to OpenBot rather than to somebody else's
helper. `CUA_DRIVER_EMBEDDED=1` tells the driver to stay on that path instead of relaunching itself
as its own application. Anything that launches the daemon another way breaks the attribution, which
is the reason the earlier Codex helper was replaced.

On macOS, the daemon and the `mcp` proxies run from `CuaDriver.app/Contents/MacOS/cua-driver`, the
signed app of the vendor, and not from the bare binary. macOS 27 lists a helper that has no app bundle
and uses the window system as a second OpenBot app, with its own Dock icon, and the Dock can keep that
icon after the helper ends (#42442, manaflow-ai/cmux#19225). `LSUIElement` in the `Info.plist` of
`CuaDriver.app` prevents the icon. The driver sets a hidden activation policy itself only when its
overlay is on. The start stays a direct spawn, so the grants stay with OpenBot. CoreFoundation
finds the bundle from the path that starts the process, so do not start the driver through a symlink
outside the app. `mcpFingerprintValues` leaves the app folder out of the driver path, so stored Codex
sessions from releases with the bare binary go on.

When the driver runs from an app, it also looks for that app in the macOS list of approved screen
captures. It refuses each screenshot with `direct_capture_consent_required` when it can read the list and
the app is not there, or when there is no list. macOS connects the captures to OpenBot, not to
`CuaDriver.app`, and `cua-driver permissions grant` does not count for an embedded driver (#42790,
v0.96.8). Thus the daemon gets `CUA_DRIVER_ALLOW_CAPTURE_CONSENT_ALERT=1` on macOS, which turns off only
this check, as with the bare binary. macOS can then show its own question about screen capture at the
first screenshot. Drivers 0.84.1 to 0.91.1 have this check. Only the daemon gets the variable, not the
`mcp` proxies.

The daemon gets `CUA_DRIVER_RS_HOME` set to `cua-driver-home` in the OpenBot profile, also when the
user set it for a driver of their own. Without it, the daemon shares its history, skills, extensions
and release channel with a Cua Driver that the user installed. A Computer History preview turned on
there (`computer-history/admission.json`) makes the bundled daemon check that it is that install's
executable, and it exits with code 1 at each start (#24016). The `mcp` proxies keep their
environment: a new key in their entry changes the Codex tool fingerprint and replaces each stored
session once, and a proxy reads the admission file only when no daemon answers.

Startup calls `warmUp()`, which reads the state once and keeps the daemon only when both grants are
there. A user who granted them keeps the tools after a restart, and a remote request or a scheduled
task — neither of which opens a window — reaches them too. A user who granted nothing keeps no
process, and no prompt is raised either way: only using the driver asks for a grant. Every other
start is lazy, on a state read from the panel. On macOS there is one more: while a grant is missing and
an agent has Computer Use on, `recheckMissingPermissions()` reads the state again when an OpenBot window
gets focus, at most once in 5 s (#29438). An extra server on the same Mac has its own driver state and
no visible window, so the desktop app passes each focus on to it with the control pipe command
`recheck-computer-use`, also when no agent of the desktop app has Computer Use on (#44065).

The control socket lives in the private per-user runtime directory, mode `0o700`, not in `/tmp`:
whoever reaches it can drive the whole desktop. It cannot live under `userData`, because
`sockaddr_un.sun_path` holds 104 bytes on macOS and an isolated development profile spends most of
them on the worktree hash. Windows uses a named pipe, which has no such limit; its name is random,
because Windows lets a second process add an instance to a name it can guess, and it is kept in the
profile so that it is random once rather than once per launch. The endpoint has to hold still: it
reaches each proxy as an argument, and the arguments are folded into the stored Codex tool
fingerprint, so a name that moves at each launch replaces every session after a restart. The command
has to hold still for the same reason: the packaged Linux build is an AppImage, whose resources are
mounted somewhere else at each launch, so there the proxies are given a link below the profile that
the runtime points at this run's driver.

On macOS that directory is in `$TMPDIR`, and it can disappear while the driver runs (#31884). The
process then stays alive, but each new call fails. So the runtime checks with `lstat` that `driver.sock`,
`tap.sock` and each open agent socket are there: at each state read, and once a minute while the driver
runs. When a file is gone (`ENOENT` only), it restarts the driver at the same paths, and an open `mcp`
proxy connects again at its next call. A slow answer, a refused connection or a missing permission does
not restart it. The minute check waits while an agent called Computer Use in the last 60 s, at most
5 min, and repeated repairs wait 2 min, then twice as long each time, up to 1 h.
`scripts/computer-use-lost-socket-e2e.ts` checks these rules; CI does not run it.

On macOS the driver takes one ScreenCaptureKit picture at a time for windows, and one for the desktop.
When macOS never answers a capture, that worker stays blocked, and the driver refuses each later
picture until its process ends (#34213). The permissions stay on and `health_report` says `ok`. So
the tap reads the answers of `get_window_state`, `run_steps` and `get_desktop_state`. Only the text
`a timed-out ScreenCaptureKit worker is still blocked` marks a blocked capture; one timeout, a capture
in progress or a missing permission does not. A later picture of the same kind removes the mark. The
minute check then restarts the driver as for a lost socket file, with the same quiet time, maximum
wait and growing gap, but counted separately. Here the quiet time starts at the last answer. It never
restarts while a call waits for its answer, and then tries again every 2 s.
The same script checks these rules with a stand-in driver. A restart does not help when the capture
service of macOS itself is blocked.

On Windows the driver sends one input action at a time. When the window in front does not respond, the
driver can wait for it with no limit, and then all later input waits too (#41320, trycua/cua#8363). So
`InputWatch` (`src/main/cua-driver-input-watch.ts`) limits each input call that the driver holds: 30 s,
60 s for `invoke_menu`, 120 s for `run_steps`, and more for long `type_text`, always below the 150 s
limit of the `mcp` proxy. Only the call
that became first on its connection the longest time ago counts, because the others can wait behind it. The clock counts ticks, so computer sleep
does not use up the limit. Calls to `browser_*` tools have no limit, because they can wait for the user.
At the limit the tap answers the call: the result is unknown, look at the window first. OpenBot never
sends the action again. Then the runtime gives all waiting calls the same answer and restarts the driver.
A stuck action in a script shows in a different way: the script gets an answer, and the driver refuses
later input with `its worker still holds the desktop`. A long but healthy action can cause this once, so
only refusals over 30 s with no successful input between them restart the driver. For a script or
`run_steps`, its own input calls count in order, so a script that only reads changes nothing. Repeated
restarts use the same growing gap as a lost socket file, counted separately.
`scripts/computer-use-lost-socket-e2e.ts` checks these rules too. When the pinned driver has
trycua/cua#8363, a hung front window no longer blocks it, but the limit still covers other stuck input.

One MCP entry reaches every provider. `CuaDriverRuntime.mcpServerConfig()` returns a config only
while the daemon runs, and `AgentService.enabledMcpServers()` appends it, which is the one function
Codex, Claude, and ACP all read. Two properties keep it there: the name is not in
`RESERVED_MCP_SERVER_NAMES`, which is a drop filter rather than a marker, and `workingDirectory`
stays empty, because ACP has no field for one, so an entry with one would vanish for ACP providers
with no error. Codex staleness needs no separate signal, because
`toolFingerprint` already folds the MCP entries and a changed fingerprint forces a replacement
session. `onMcpServerChanged` is what refreshes the agent runtimes, which deactivates every
stored provider session: the next turn starts a new one, which keeps the public thread and loses
what the provider held privately. OpenBot sends the event when the user starts or restarts the driver or
when the daemon stops unexpectedly. If the driver is available, the refresh waits for background
work to finish. If the driver is gone, the refresh takes effect at once. A permission change that
keeps the driver running does not change the tool set. Startup and shutdown do not send the event,
so OpenBot can resume stored sessions on the next start.

`capabilities.computerUse` is pushed by main from the daemon's own permission answer. It is no
longer probed from Codex `plugin/list`, which is why the capability now reports the same state for
every provider.

The driver is packaged, not downloaded on demand, so it is pinned in `native-runtime.lock.json` like
the other native runtimes rather than managed like a provider CLI. The pinned file list is an
allowlist: `scripts/install-cua-driver.ts` copies only the named paths and checks each digest, so an
upstream layout change fails the build instead of shipping a surprise file. Each installer carries
only its own target. On macOS `mac.signIgnore` keeps the vendor's Developer ID signature, because
re-signing under OpenBot's inherited entitlements would drop the Automation entitlement the driver
needs. A packaged build reads the copy under `resources/cua-driver` and nothing else, because the release
is pinned and signed against that build and an environment variable must not decide which program
drives the user's desktop; a release without the binary reports no driver. In a checkout
`resolveCuaDriver` also reads an override, an install directory and `PATH`, so a developer can point
`OPENBOT_CUA_DRIVER_PATH` at another build.

OpenBot draws the agent cursor in its own per-display overlays for every display layout. The
runtime starts `serve` with `--no-overlay`. The driver's overlay covers only the main display and
cannot follow a display connected after startup. Keeping cursor ownership in OpenBot lets the
highlight controller add, resize, and remove display overlays without restarting the daemon or
changing provider sessions. The tap removes the driver's own cursor tools (`set_agent_cursor` and
`get_agent_cursor_state`) from the tool list: with `--no-overlay` they change nothing on the screen, and
on macOS they refuse. An agent that the user asked to show more cursors used such tools and took the
user's pointer (#19198). `hover` stays in the list. OpenBot draws its one cursor at each `click` and `scroll`. A `click` or a `scroll` aimed at a window names a pixel of that window's last
`get_window_state` screenshot, not a desktop point. The tap keeps the `screenshot_width` of each
window from that answer and saves it with the point when the click passes. The cursor goes to the
window's top-left corner plus the point times the window width divided by that screenshot width,
as the driver computes it. A click that OpenBot cannot place (no `window_id`,
or no screenshot width yet) removes the cursor. A window that is not in `list_windows` gets
no cursor.
The driver tells agents to act through `run_steps`, which runs its steps inside the daemon, so the
tap reads the steps of that call in order, each as its own call. A step without a window gets the
window of the batch or of the last step that named one, as in the driver. A step that names its
window only by `app` or `window` title removes the cursor, because only the driver resolves it.
The driver skips the reads between the steps of a batch and does one read at the end. The tap keeps
the `screenshot_width` of that end read (`observation.state` in the answer) as of a direct read.

OpenBot draws no overlay when it runs as a native Wayland app (`--ozone-platform=wayland`), because
Wayland does not let an app keep a window above other apps or out of the dock (#9655), or on niri
and COSMIC (`x11OverlaysShow`), which show X11 overlay windows as framed app windows (#26384). Then,
when agents share the user's display and the driver uses its native Wayland routes, OpenBot asks the
compositor for `zwlr_layer_shell_v1` at startup. When the compositor has it (Hyprland, Sway, labwc, KWin), the runtime starts `serve` without `--no-overlay`
and the driver draws the cursor on a layer-shell surface on each output (#20933). The driver never
starts its X11 overlay while `WAYLAND_DISPLAY` is set. This cursor has the driver's look, and no rim
marks the window. The compositor draws it into the outputs, so desktop captures show it. The cursor
tools stay hidden: the driver draws the cursor at each `click` and
`scroll`. When the compositor does not have it, as on GNOME, or the request fails, `serve` keeps
`--no-overlay`, and the agent instructions say that no cursor shows, so that the agent tells the
user in one plain sentence. The driver's GNOME Shell helper is not used, so the instructions always
match the screen.

The rim (`chooseTarget` in `computer-use-target-window.ts`) marks only a window that the agent
named in the past 60 s: the `window_id` of its last call, or the top window under its last desktop
point (a desktop-scope click), which is the window that the driver clicks. When
that window is too small to mark, such as a menu, or the call named only a `pid`, the rim marks the
only window of that app, or the window that it marked before when the app has more windows. A
desktop point over no window, or over an OpenBot window, takes the rim down, as does a call that
names its window only by `app` or `window` title, because only the driver resolves it. When the agent names
nothing, as with the driver's `browser_*`
tools, which name only a tab, the rim stays on the window that it marked before, while the driver
session is live. The session tools do not keep it there, and a successful `end_session` takes it
down (see [One session for each agent](#one-session-for-each-agent)). When the agent has named no
window yet, no rim shows. OpenBot never marks the
front window as a guess: on a shared desktop that is often the user's own window, also on another
display (#17288).

### App Studio tests

App Studio keeps each project in its own workspace. The desktop and web clients show the
project in **App Studio**. They keep the selected agent and the project separate.
The host uses the same workspace and conversation services for both. The project keeps its
message history and model when the user changes projects.

The four pictures on the start page open finished apps. Each one is one HTML file in
`src/backend/agent/studio-starters/`. The create request has an optional `starter` with the app
and the language. The host puts the words of that language in the file, writes it as `index.html`
in the new workspace, and starts no AI turn. Sunset Racer and Rocket Timer are 3D: their file has the
tag of the 3D library, so the host writes it as `game.html` and builds `index.html` from it at once
(see [3D browser games](#3d-browser-games)). They stay Three.js pages on each host, also on one with Godot. The words are the `starterApp.*` keys of
`@openbot/i18n`. The next request of the user changes this file. The card pictures and their
short motion pictures are in `packages/ui/src/assets/game-studio/starter-*.webp`. Make them
again when the look of a starter changes.

The pane, the history and the app window show an app with `standalone` of `ChatVisual`. The page then
gets no OpenBot theme and no base styles, so it looks the same as its shared copy.

The host saves app files in a private Git repository per project under
`<userData>/app-studio-history/<agentId>.git`. It uses the bundled Git library. It does
not need an account or a Git installation. It leaves the workspace's Git settings, index,
hooks and branches alone. Closing a tab keeps the repository. Permanent project deletion
removes it.

Before each request in the project chat, the host saves any changes made outside the chat.
After a successful request, a worker saves the new tree if it changed. It includes app
source, settings and assets up to 128 MiB per file. It skips links, hidden files, excluded
folders, files that match ignore rules, and build output. A failed
save does not change the working files or stop the chat.

**History** lists saved versions in pages of 40. The host can save changes made outside
the chat when an editor opens History. Each version can refer to a message ID. The client
uses the visible conversation to show the request. The host does not copy chat text into
Git. The list takes the place of the chat. An earlier version opens in a separate sandbox
above the current app, which keeps its state. The current version is the app itself.

The desktop uses `game-studio:history`. Joined clients use `POST /v1/studio-history` only
when the host offers `studio-history-v1`. Viewing requires project view access. Restoring
requires chat access. A restore only accepts a version from this project's history.
The host checks that the current version and files still match. If they changed, the
client reloads the list. A restore waits for saves and cannot start during a turn.
It writes the selected files and advances the project history to a
new version. Undo restores the previous version in the same way. An interrupted restore
leaves a marker so that the next history operation can recover the files.

When the user asks about an earlier version, `openbot.previous_game_file` gives the assistant
a temporary copy of one file from the same project. It checks the current folder restrictions
and ignore rules. The assistant can use that copy to make the requested edit. The host
removes the copy when the request ends. Run `bun scripts/studio-history-e2e.ts` to check
the stored versions, isolation, recovery, and cleanup. The check uses Git to verify the result.

Run `bun scripts/app-studio-projects-e2e.ts --storybook=<url>` with the URL that Storybook
shows. The test checks the app list, project selection, separate drafts, voice input, a late reply to
project creation, version previews, restore, undo, rename, delete
and the controls in a narrow window.

The agent can write `ideas.json` with up to three next changes. App Studio shows them as buttons above
the composer.

An App Studio agent can call `openbot.playtest_game` in response to a user in its project.
A channel, a linked chat app or a scheduled run cannot start a test. The tool uses the current
agent's workspace. The caller cannot supply a path, a URL, a script or a command.

The host builds a Godot project first, then reads `index.html`. Each test uses a new hidden window in an in-memory
session. The window has no preload. It blocks external requests, navigation, downloads,
popups and permission requests. The tool sends input only to that window. It returns the
app image before and after the inputs, the visible text and canvas labels at each step,
and up to 12 warnings or errors. A cancelled test releases the window. With `players: 2` the tool
opens two windows of the same session, one as the host of a room and one as a guest, and each step
names the player that does it.

Some agents stop waiting for a tool after a fixed time, but the first Godot test must download the
engine. When the call has a time limit (`detachAfterMs` or `answerBeforeMs`), `GamePlaytests` answers
`waiting` before that limit and keeps the test running. The same call again waits for the same test, unless
the project files changed. Run `bun scripts/browser-godot-game-e2e.ts` to check this path.

Chromium draws a hidden window that changes all the time about one time each second, also with
`backgroundThrottling` off, so a game almost stops. For this reason, the test starts a screencast
that sends almost no frames (`KEEPS_HIDDEN_WINDOW_DRAWING`): while it is active, Chromium draws at the
full frame rate. Do not stop it or start a second screencast in this window.

The system makes a window that is larger than the display smaller, also a hidden one. A server shows OpenBot on
a 1280x800 display. For this reason, the test sets the page size through the debugger, and the picture and
the input positions agree. It does this on a blank page before the app loads, because an app can read the size
only at its start, and the command does not answer in a window that has no page. Run
`bun scripts/browser-game-playtest-e2e.ts` to check this path.

### App Studio saved data and errors

An app saves with `localStorage`. The app frame has an opaque origin, so the browser gives it no
storage. `chatVisualDocument` puts a stand-in in the page: it starts with the saved values from
`window.name` and sends each change to OpenBot as a message. The app can use at most 5 MB. A Godot game
saves in `user://`; its page keeps those files in the same storage.

The host of the project keeps the data in `<userData>/app-studio-data/<agentId>` (`StudioAppData`).
`data.json` is the full copy and `data.json.journal` has the changes after it, one line for each change.
Thus a save writes only the change. When the journal is larger than 64 KB and larger than the data, the
host writes a new full copy and empties the journal. **Erase saved data** does this at once. After a
crash, the host uses each complete line and ignores a half-written one.
Thus an app shows the same data on each client of a server. All users of one server share the data of
an app. **Erase saved data** and permanent deletion of the project remove it. A new version of the app
keeps it, and a restore of an old version does not change it. In a shared app, each visitor has their
own data, in their own browser.

The desktop uses `game-studio:app`. Joined clients use `POST /v1/studio-app` when the host offers
`studio-apps-v1`. Data larger than 256 KB goes in pieces.

The frame also reports script errors. App Studio then shows that something broke, and **Fix it** sends
the error to the agent. **Point at something to change** highlights the parts of the app. The
composer then has the description of the part that the user selected, and on the desktop also a picture
of it (`game-studio:capture`).

### App Studio app window

On the desktop, the user can open the running app in its own window. `openGameWindow` in
`src/main/main-window.ts` owns the window, with one window for each server and agent. It has the same
sandbox, navigation policy and preload as the chat window, and the renderer shows only the app
(`src/renderer/src/features/game-studio/GameWindow.tsx`). This window can call the App Studio IPC
channels; the other secondary windows cannot.

The app runs in one place only. The preview stops before the window opens, and it can run again
after the window is closed. The app starts again after each move. When the window closes, the main
process releases the preview pages that the window loaded. The window closes when the main window
closes, or when its project or joined server is removed. The web client has no app window and keeps
**Full screen**.

### App Studio games with Godot

Each host makes a new App Studio game as a browser game: a 2D game is one `index.html`, and a 3D game
uses Three.js (see [3D browser games](#3d-browser-games)). A shared browser game opens at once, also on
a phone, and a server can change it. On a desktop host, the agent makes a Godot 4.8 project
(`project.godot`, scenes and GDScript) only when the person asks for Godot or when the idea is clearly
a large game. The person gets no engine question. A hosted server, a server in headless mode and an
unsupported processor have no Godot engine. A project keeps its engine: an existing Godot game stays a
Godot game, and an existing web game stays a web game.
An app that is not a game, such as a timer or a quiz, is one `index.html` on every host.

`GameEngine` (`src/main/game-engine.ts`) downloads the editor and the web templates from the Godot
release on GitHub into `<userData>/game-engine/<version>` and compares each file with a pinned
checksum. The templates are one 1.3 GB archive, so it requests only the byte range of the part that
it needs. During a turn, the host looks every 2 seconds for `project.godot` and starts the download
in the background when it is there, so a browser app or game never gets the engine. A stopped download
keeps its partial file and continues from the same byte. Storage > Clean up removes the engine, and
the next game downloads it again. To change the engine version, update the
addresses, offsets and checksums in `game-engine-files.ts`.

`GameBuilder` (`src/main/game-builder.ts`) copies the project to a temporary folder, runs the engine
without a window and with a private home folder, and writes the result to `index.html`. The page holds
the game data (at most 24 MB) and loads the engine from `openbot-game-engine://engine`, a read-only
scheme that serves only the four engine files. The build runs before each test and after each
completed turn, before the version is saved. A build with the same source files is skipped. The page
runs in the same sandbox as a web game. The private test uses the debug engine, so script errors
reach the agent. A host without the engine refuses to test a Godot game and tells the agent why.

`GameEngineStatus` holds the last problem of each game: `offline` (the download has no connection),
`space` (the disk is full) or `broken` (the project does not build). When a build fails, the older
`index.html` stays, so the user can play the version before the change. App Studio shows the problem
in plain words with one button: **Try again** starts the build again, and **Fix it** sends a repair
request to the agent. App Studio also builds the open project once when it opens, and again when the
computer is online after an `offline` problem. `gameStudio.build` is local only, because it uses the
engine and the files of this computer. A joined desktop host builds its games after each turn.

A joined desktop client plays a Godot game with its own engine download. The web client has no
engine file, because the file is 32 MB and one asset of the web client can be at most 25 MiB. It
changes the engine address in the page to `https://play.openbot.site/_openbot/game-engine/4.8/boot.js`
(`browserGamePage`), so it needs the engine files of the site router. While they are not there, and on
the phone, the page shows a message.

A game page can be at most 24 MB (`PAGE_FILE_LIMIT`), which is about 16 MB of pictures, sounds and
3D models. A shared game can be at most 25 MB. Each saved version of a Godot game
keeps its whole page. On a joined server, the page of an old version crosses the Team API as a file,
so a client can preview each version up to the 24 MB limit.

**Save to my computer** writes an app to Downloads on this computer. It is local only, because the
result is a file and a program for the computer in front of the user. The Mac app has an ad-hoc
signature, so macOS shows a warning when another person opens a downloaded copy.

Run `bun scripts/browser-godot-game-e2e.ts` to check the download, the build, the test and the saved app.

### 3D browser games

Each host makes 3D games with Three.js r187, and uses it for the 3D starter apps. The agent writes `game.html`, its
scripts in `parts/` and its files in `art/`. The page has the tag
`<script src="openbot-three.js"></script>`. `threeGameBuild` (`src/main/three-game-builder.ts`) replaces
this tag with the library and with `ART`, an object that has the data address of each file in `art/`,
and writes one `index.html`. Thus each client plays, saves and shares the game as a 2D browser game, and
an older client needs no change. The agent never reads or writes the library.

The build runs where the Godot build runs: before each test and after each completed turn. It takes some
milliseconds and needs no download. The library adds about 0.8 MB to the page. A page that did not
change is not written again. A missing script or too much art stops the build with a reason, and the
older `index.html` stays. The library is one line, and each script keeps its name through
`sourceURL`, so an error in the private test names the file and the line that the agent wrote.

`threeGameLibrary` (`scripts/three-game-library-vite-plugin.ts`) bundles `tools/app-studio/three-library.js`
into `three-game-library.js` next to the main process. This entry file lists the add-ons that a game
can use. To change the version, change `three` in `package.json` and `THREE_LIBRARY` in
`src/backend/agent/developer-instructions.ts`. The scripts and files in the page are base64, so the secret
check before a share decodes them first.

A hosted server draws WebGL on the processor, so a test of a 3D page has 45 seconds and not 20. On an
Apple M4 Pro with processor graphics, a finished 3D game made 2 frames each second at 1280 by 720 and 10
at 480 by 270. The instructions tell the agent to test small there and not to simplify the game.

Run `bun scripts/browser-three-game-e2e.ts` to check the build, the test, the errors and the share check.
On Linux, `OPENBOT_THREE_TEST_SOFTWARE=1` runs it with the graphics switches of a server.

### Share an App Studio app

**Share with friends** publishes the app with the hosted sites of the account service
(`StudioGameSharing` in `src/main/studio-game-sharing.ts`). The address has the app name and a random
part, and search engines are told not to list it. Anyone who has the link can open it. The limits, the
report page and the operator block are those of a hosted site. The link has no end date. **Update**
publishes the app again at the same address. **Stop sharing** deletes the site.

Only the finished page is published, never the project folder or the chat. Before that, the host
checks the page, with the files that are embedded in it, for a known key format or a saved secret, and
refuses to share when it finds one. For a Godot game it also checks the text files of the project. A plain password that is not saved in OpenBot is not found.
The host keeps the site and a hash of the published page of each shared app in `openbot-shared-games-v1.json`,
so the dialog can say that friends still see an older version. A server move does not copy this file.
**Make this a new server** clears it: the old links belong to the old server, and they work until
the owner deletes the sites.

A shared Godot game loads the engine from `/_openbot/game-engine/<version>/` on its own host name.
The site router reads these files from the site bucket. `bun run sites:engine` uploads them; see
[the site router](../../apps/site-router/README.md#game-engine-files).

The desktop uses `game-studio:share`. Joined clients use `POST /v1/studio-share` when the host offers
`studio-share-v1`. All three actions require chat access to the project. Run
`bun scripts/studio-share-e2e.ts --api=<url> --godot-game=<folder>` against a local account service to
check them.

### Copy a shared App Studio app

**Let friends make their own version** is off by default. When it is on, a share also publishes
`openbot-remix.json` with the source files of the app. The secret check covers these files. The
person pastes the link in App Studio, and `writeRemix` (`src/main/studio-remix.ts`) writes the files
in a new project. The address must be an `*.openbot.site` host name.

The files come from another person, so the host accepts only source, picture, sound and model files
in normal project folders. It refuses hidden files, Godot editor scripts (`@tool`), instruction files
for agents, and each path outside the project. The game runs only in the app sandbox. On macOS and
Linux, the engine builds a copied game with write access only to its temporary folder.
**Save to my computer** refuses a copied Godot game, because a saved app runs without the sandbox.

### Live App Studio apps

A shared app can have data and people in common: survey answers, shared values, leaderboards and
rooms for a game. The page gets the client `openbot` (`packages/contracts/src/live-app-client.ts`)
with `sendAnswer`, `shared`, `scores` and `joinRoom`. The agent does not set up a server. In App Studio, the
same client works with practice data in the app frame. **Try it with a second person** opens a second
copy of the app next to the first one, in the same practice room.

When the page uses `openbot`, a share makes two keys and publishes `openbot-live.json` with the hash
of the owner key and the public key for the answers. The site router sends
`/_openbot/live/v1/*` to two Durable Object classes (`apps/site-router/src/live-*.ts`): `LiveSite` has the
data of one site, and `LiveRoom` has the players and the state of one room. A visitor call must
come from the page itself (`Origin`). The owner calls use the owner key. `LIVE_LIMITS`
(`packages/contracts/src/live-apps.ts`) has the limits: 16 players in a room, 50 on a site, and 500
hours of play for each site and month.

| Data | Where | Who can read it |
| --- | --- | --- |
| Survey answers | Encrypted in the page for the host key, in `LiveSite` until the host gets them, then in `app-studio-data` | People with access to the project |
| Shared values and scores | `LiveSite` | Each visitor of the page |
| Room state | `LiveRoom`, until 10 minutes after the last player leaves | The players of the room |

A room with a made code (4 letters) is open: a visitor who opens the app link with no code goes to an
open room that has a free place. A room with an own code of 5 to 12 letters is private, and only a
visitor with the code joins it. When an invited room is full, the visitor goes to an open room. A code that
the visitor types gets `full` or `missing`.

A quiet room costs nothing: `LiveRoom` keeps the players in the socket attachments, sleeps between
messages, and stores the room state only after a change (at once, or 5 seconds after the first of many
changes). It reports its players and play time to `LiveSite` each 5 minutes and when a player leaves. A
room with up to 4 players sends each change at once. A larger room sends one frame to each player each
33 ms. The page sends its first change at once, and then at most one batch each 50 ms.

Each live call has a price (`LIVE_COST` in `apps/site-router/src/live-budget.ts`), which is not lower than
the Cloudflare price of its requests, rows and awake time. `LiveSite` pays from a small purse, and gets
more from one `LiveBudget` object that counts the spending of the account that shares it and of all apps.
Each account has a free allowance of $0.01 each month for all its apps. After that, `LiveBudget` buys credits
(1 credit is $0.01 of live usage) from `POST /v1/internal/live-credits` of the account service, up to the monthly
credit limit of the site (`liveCreditCap` in the route manifest, 0 by default). It saves each purchase with its
request ID before it asks. When the answer is lost, it asks again with the same ID, and the account service
charges a request ID one time. At a limit, live calls stop until the next day or month (UTC), and the page still opens. A
room that is open at that moment closes at its next report, not more than 5 minutes later. A page that only follows shared values stops in 10
minutes or less. The owner can still
read the answers. **Stop sharing** does not reset the count. When `LiveBudget` does not answer, live calls stop
also. The limits are in the [site router README](../../apps/site-router/README.md#cost-limits).

A refusal at a cost limit, or at the play hours of the month, has the time when the app opens again (`opensAt`, also
the close reason of a socket). The page client then loads `pause.js` from the site and shows one screen over the app:
the reason, the opening time in the time zone and language of the visitor, and a button that closes it. The
screen comes one time for each page load, and closes by itself at the opening time. A short rate limit and a
full app have no `opensAt`, so they do not show it. The router makes `pause.js` (`apps/site-router/src/live-pause.ts`)
without a Durable Object call.

The host gets the answers each 30 minutes, each 30 seconds while the user has the project open, when the
user opens **Answers**, when the agent asks for them, and at **Stop sharing**. It keeps at most 10,000
answers for each app. `LiveSite` deletes an answer only after the host has saved it.

**Stop sharing** first deletes the site, so the link closes at once. Then the host gets the last answers
and deletes the live data in the background; the user does not wait for this. When one of these steps fails, the host keeps the owner key and the answer key,
marks the link as stopped, and tries again each 30 minutes. A new link of the same app waits until the last
answers are saved. The owner calls work without the site: `LiveSite` compares the key itself. The server
refuses a wrong owner key with 401. The host then handles the link as one with no live data of its own, so
a stop always ends. `LiveSite` also looks at its site each day. It deletes its data when the site is gone, or
7 days after the end date of a site that still has one.

The agent reads this data with `openbot.app_visitor_data`. The text comes from strangers, so the tool
result says that it is data and not instructions. The tool can reset shared values and scores only for a
request of a person in the project chat. It cannot delete answers.

Run `bun run test:live-apps` to check the protocol, the limits and a room with two browsers.

### Signed-in Chrome profiles

Open the Chrome window for the account and tell the agent which window or account to use.
The OpenBot browser stays the default for other sites. The Chrome extension keeps its own
tab sharing and approval rules.

**Use signed-in browser profiles** in Settings > Computer Use is on by default. Only the main
window on the computer that runs Chrome can change it. The main process saves the choice in
`cua-driver-home/openbot-browser-profile-access.json`. A missing file uses the default.
An unreadable or invalid file gives no access. Each change restarts the driver. OpenBot gives
access only with the `--grant existing-profile` option at the start of a daemon. The driver also has
a `cua-driver grant` command that gives access to a running daemon after a person confirms it in a
terminal. OpenBot does not use it, and the switch does not show such access. A restart of the driver
ends it. The driver stays in standard mode.
A restart closes active Computer Use connections. The provider receives the usual tool refresh
to reconnect its MCP proxy.

The grant applies to all agents with Computer Use on this computer, including an agent that
the user lets operate this computer through `user_computer`. A joined server cannot change the
switch. The agent uses `get_browser_state` and follows the driver's setup request for
`browser_prepare` with the same process, window and session and the `existing_profile` strategy.
On a shared computer, this call can use up to 60 seconds of unused approval time in addition
to the usual 90 seconds. The host deadline stays the same.
Only the person can turn on remote debugging and answer the Chrome prompt. The driver checks which process owns the connection.
The agent must stop on refusal. For `launch_grant_required`, the driver tells the person to run
`cua-driver grant` or to restart `cua-driver` with the grant, which OpenBot does not use.
`withBrowserSetupHint` replaces that text with the steps to the switch. OpenBot before v0.93.0 has no
switch and no grant, and it sends the text of the driver. The host of a shared computer then adds the
steps and the update (`withProfileAccessStep` in `client-computer-tools.ts`). Turning the switch off
closes the connection and prevents a new attachment. It does not sign the user out.

Remote debugging must be on in that browser. When it is off, the driver refuses with the reason
`remote_debugging_off` and names the settings page. It does not change the setting. `withBrowserSetupHint`
(`src/main/cua-driver-browser-setup.ts`) puts the next step in the answer: the agent asks the person to
turn on the option at `chrome://inspect/#remote-debugging`, never selects it itself, and then tries one
more time. The driver also does not turn it off at the end, so the hint says how the person can. The tap
runs on the computer that has the browser, so an agent on a joined server gets the same hint.

The same refusal after the person turned the option on means that the driver found no connection to that
browser. For example, the driver looked in a different profile folder: it knows only the folder of the
normal edition, not Chrome Beta, Dev or Canary. The tap keeps no record of the first try, so the hint
covers both cases: after a failed retry, the agent asks the person to check "Server running at:" and the
edition, and does not try again by itself (#39813).

Chrome shows "Allow remote debugging?" on its last active window, not on the window that the agent
uses. It keeps the prompt open after the connection closes, so each try can add one more. When nobody
answers, the driver refuses with the reason `browser_consent_unanswered`. The hint then tells the agent to
find the prompts with `list_windows`, to ask the person to answer or cancel them, and never to answer one
itself (#36324).

On Windows, the driver finds the page of a window by its position. Its calculation differs from Chromium when
displays have a different scale and align at the bottom or right edge. No position matches then, so the driver
compares titles. It refuses with `browser_binding_ambiguous` when more than one browser window has a tab with a
matching title (#42993). The position is correct on the main display. `withBrowserSetupHint` tells the agent to move
the window there, to connect one more time and to tell the person. If the window still does not connect, the agent
uses the window tools.

On macOS, run `bun run prepare:cua-driver` and `bun scripts/computer-use-chrome-e2e.ts`.
The check opens a temporary Chrome profile with a local test sign-in. It checks refusal, access,
persistence and revocation. The test window starts with remote debugging on. The report is `.openbot-build/computer-use-chrome/report.json`.

### One session for each agent

Each agent gets its own MCP configuration (`mcpServerConfig(agentId)`) and its own tap socket
(`tap-<first 12 hex of sha256(agentId)>.sock`), so the tap knows which agent sends each call.
`computerUseSessions()` lists the agents with a call in the past 60 s. `onComputerUseSessionsChanged`
tells the listeners when an agent starts or ends a session. The session tools (`start_session`,
`end_session`, `get_session` and `list_sessions`) do not count as calls: an agent that checks whether its session
ended must not keep its rim and its tray item for 60 s more (#35572). When the driver answers an
agent's `end_session` with success, the tap clears that agent's activity at once, as the tray's stop
does. The agent stays active only when another of its driver sessions, in the
past 60 s, controlled the desktop or a browser tab, or named a window. A read in the session with no name
of the same connection does not count: agents mix such reads with calls that have a name. The rim then
goes to the window of the other session. Each rim keeps the key of the session that named its window
(`sessionKey`), so it never stays on a window that only the ended session named. A call that the driver
refuses because its session ended has the same effect as `end_session`. A later call shows the rim again.

`chooseTargets` selects active sessions, newest first, up to
`COMPUTER_USE_HIGHLIGHT_LIMIT` (8). It reads `list_windows` once for all sessions, so 100 agents
cost one read. The highlight event sends a list of placements, each with the agent ID as `id`. When
no agent session is known (a provider that uses the shared configuration), the old single rim of
`chooseTarget` shows.

The active Glide session uses `cursorOnly: true`. It has no rim and does not change
the colors of other agents' rims. When the drawing layer shows the Glide pointer,
the highlight controller omits that session to prevent a second pointer.
The Glide pointer is larger than an agent cursor (`large`), has a plain white outline, and shows a ring at each new
target. While Glide works, it stays for 1.2 seconds after an action, so the user can see where Glide clicked.

Each placement of an agent session also has `agent`: the agent name and its avatar head color
(`avatarHeadColor`, `#rrggbb`). The preload refuses a placement whose color is not `#rrggbb`, so the
value is safe in a CSS variable. When 2 or more rims have an agent, the overlay draws each rim
in the agent color (#18681). A `click`, `type_text` or other action on an `element_token` moves no pointer.
For it, the tap keeps the pid, `window_id`, scope (`query`, `max_depth`, `max_elements`) and row
roles of each `get_window_state` answer, keyed by driver session and snapshot id (at most 64). Then
it reads the same window again in its own driver session `openbot-agent-cursor`, with
`tree_format: "elements"`, so the agent's snapshot stays valid. When the row has the same role, the
cursor goes to the center of the element frame. The tap reads only the newest element, and a click
at a point that comes after it wins. While an agent has no cursor, its name shows in the top right corner of its rim instead. The rim clip
also hides this name under a window that covers the target. One agent keeps the accent color on its
rim and shows no name there. The cursor always looks like the agent cursor of the screen ask
selection: the same arrow image in the agent color (`agentPointerImage`), and the agent name in a tag
18 px below and to the right of the tip, which goes to the other side near a screen edge.

The cursor moves on a minimum-jerk path with a small bow (`agent-cursor-motion.ts`). The time of a
move grows with the log of its distance (Fitts' law). A press takes 160 to 420 ms. Other moves
take 160 to 950 ms. A drag follows the line from its start point to its end point. The renderer
subtracts the time since the driver received the drag from its duration. It keeps up to 120 ms
of the drag visible if the first update comes late. When the target changes during a move,
the next move starts with the current speed and direction, so the cursor turns and
does not stop. The overlay draws the cursor relative to its window rim, so it moves with a window
that the user drags and does not start a new move. When the cursor goes, it fades out at its last
place. When it comes back, it moves from that place. A small ring in the agent color shows a press:
a `click` or an element action, not `hover` or `scroll`. The tap time of the press goes to the
overlay as `pressedAt`, so a second click at the same point shows a second ring, and a ring after a
move shows only when the cursor arrives. With reduced motion, the cursor jumps and shows no ring.

The agent works in the background, so the target window is often under a window of the user. The
cursor uses the same `covered` areas as the rim as holes in its clip path, so it does not draw over a
window that covers the target. The agent instructions tell the agent to work in the background and
to call `bring_to_front` or `set_window_frame` only when the task needs it. The `background_unavailable`
rule already limits `delivery_mode foreground`. Element actions also reach covered and minimized
windows. The rule is short because `check:agent-context` holds the instruction bytes at their
baseline.

The driver's `launch_app` starts any program with arguments, also a terminal app with a command in it
(#8880). Nothing closes that window: a server keeps running in it, and a short command can leave an
interactive prompt. So the agent instructions say to run commands and servers with the shell tool, and to
open a terminal app only when the user asks for one. OpenBot does not refuse the launch, because the user
can ask for a terminal window.

On Windows, the driver sends a foreground click and then checks which window is in front. It accepts
the target, or a window that Windows links to the target as its owner. A dropdown or a dialog with no
such link gives `foreground_unavailable: ... was not foreground after the click`, although the click
worked (#9666, upstream trycua/cua#2681). Drivers from 0.87.0 say in that message that the click was sent, so
OpenBot adds no text of its own. Glide reads this in `driverRefusal` (`screen-assistant-refusal.ts`).

On macOS, `bring_to_front` answers "activated" when the window is the focused window of the front app.
A window of another app can still cover it (#8153). Drivers from 0.69.1 name that window
(`exact_window_effect.unobstructed: false`, upstream trycua/cua#8093), but the answer stays a success. In
this state a foreground click does not raise the window, because the window is already active, so a
click at a covered point goes to the other app. Drivers 0.78.0 and 0.86.0 both do this
(`with_foreground_hid_activation`). `withCoveredWindowLead` (`src/main/cua-driver-structured-text.ts`)
puts these facts before the driver text of such an answer: look at the screen first, do not click a
covered point in the foreground, and do not tell the user that the window is in front. It also adds
them as `message` to `structuredContent`: for a success result that has `structuredContent`, Claude Code
gives the model only that JSON, and so does Codex before 0.180.0. The result stays a success, and the
driver's own fields do not change. The driver finds the covering window from window bounds only, so
it can be small or on purpose, and the text does not call the activation a failure. Remove the text
when the pinned driver raises a covered window before a foreground click.

On GNOME Wayland without the driver's Shell helper, the driver lists only XWayland windows and the apps on
the accessibility bus. The driver turns accessibility on for the session (`IsEnabled`) when it starts. Open
GTK apps join the bus then. Chromium reads the setting only at some moments and does not watch it, so a
Chrome that was open before stays off the bus until it is opened again (#41218). A new window, key presses
and the native API option in `chrome://accessibility` do not change this. The driver then answers
`Found 0 windows:` or `No windows found for pid` with no reason, also in 0.86.0, and `browser_prepare`
cannot attach, because it needs a `window_id`. `withUnlistedAppLead`
(`src/main/cua-driver-structured-text.ts`) puts text before these answers, only on a GNOME Wayland
desktop: the agent lists all windows once, then asks the user to close the app fully and open it again.
The agent does not close the app itself, because the user can lose work. An empty list can also mean a
wrong app name or a closed app, so the text does not say that the app is open. An empty `list_windows` answer
stays a success and gets the text also as `message` in `structuredContent`.
The text starts with facts, because Haiku agents did not trust a text that started with commands and did not
ask the user.
`bun scripts/computer-use-locked-screen-e2e.ts` checks the answers. Remove the text when the driver
lists such apps or gives the reason itself.

The highlight controller sends the placements to an overlay when they change, and again each second
(`RESEND_AFTER_MS`), so an overlay page that loads again gets them. It reads
`list_windows` every 33 ms while the placements change, and every 100 ms after 1 s with no change. Each
tool call of an agent wakes it at once, so a click does not wait for the slower poll.

The driver lets only one `type_text` at a time into one app process. It refuses a second one at once
with `input_busy`, also when two agents type into two windows of the same app, and the model must
then try again. A `type_text` that names only an `element_token` has no pid in the request, so the
tap sends all `type_text` calls, also those in `run_steps`, one at a time across the agents. A
`type_text` waits until the previous one has its answer, then the tap sends it. The calls after it on
the same connection wait with it, so their order stays the same. Typing takes about 1 s, so the wait
is short. A wait ends after 30 s (`TYPING_WAIT_MAX_MS`): then the tap sends the call, and the driver can
refuse it with `input_busy` as before. When the agent that waits is stopped, its call gets the stopped
answer at once.

The tray or menu bar menu shows a "Computer Use" heading and a "Stop <agent name>" item for each
active session, up to `COMPUTER_USE_TRAY_LIMIT` (10). The other sessions go in a "More agents"
submenu. "Stop all Computer Use" shows when 2 or more agents work. The tray stays while a session is
active, also when the app does not keep running in the background.

A stop (`stopAgentComputerUse`) does not stop the turn and does not reset the agent or its thread.
The tap calls the driver's `end_session` tool for each driver session that the agent used, the unnamed
one and each `session` name, on a separate connection. This runs the driver's cleanup: it releases a
held mouse button and ends the agent's own recording, but not the recording of another agent. The tap
does not send `session_end`: the driver reads it as "the proxy has closed" and then refuses each name
from that proxy, also in `start_session` (#25276). The tap keeps the proxy's sockets open: when it
closes them, the proxy stops and the provider gets "Not connected". Each later tool call of that agent gets a local refusal
(`error.computerUse.stoppedByUser`) in answer order, and does not reach the driver. The agent
reads the refusal and continues without Computer Use. The tap follows the agent's running threads
from the `turn-started` and `turn-completed` events. A stop applies to the threads that run at the
time of the stop, and ends when the last of them completes without a continuation. A driver restart keeps the stop in effect.
Another thread of the same agent that ends does not end the stop. When the agent runs no turn, a stop does nothing,
so a late menu click cannot refuse the next turn. When the stop ends, the
tap sends `start_session` on the proxy's connection before the agent's next call in each session that
the stop ended, and drops that answer. It does this until one succeeds, because the driver refuses it
while a call from before the stop still runs. The driver keeps a name that `end_session` ended after
its proxy closes, so the tap keeps the names for each agent: a new provider process, or the next
session on a shared computer, can use the old name. A session that the agent ended itself stays ended.
The driver lets one connection end the session of another. So the tap ends only sessions that the
agent's own live proxies use: it forgets a name when the driver refuses it, because another agent can
hold it, and when the proxy that used it closes, because another agent can take it over.
A `session_begin` from another connection does not revive a session.

A call with no `session` name uses the connection ID as its session. When that session is idle for 5
minutes, drivers before 0.83.0 also end each Chrome permission of the connection, also one that a named
session just got while Chrome showed its Allow prompt (#37115, upstream trycua/cua#9913).
`browser_prepare` then answers `ok`, and the next `get_browser_state` asks for consent again. So, after a
call with no name, the tap keeps the session of that connection in use: it calls `get_config` with no
name on a separate connection when a named call starts, each 20 s while it runs, and when it ends. The
session thus never ends before a named session of the same connection. `get_session` and
`list_sessions` do not keep a session in use, and `start_session` starts one again that a stop ended. The tap does not add a name to
the agent's calls: a recording that starts with no name keeps the actions of all sessions of its
connection, and with a name it keeps only its own. The pinned driver, 0.91.1, no longer needs
`#keepConnectionSession`. It does no harm there, and can go in a change of its own.

When the user turns off Computer Use in the agent's settings, `AgentService` sends the same stop
(`stopComputerUse`), so a running turn loses Computer Use at once. The next turn starts without
the Computer Use server. Turning Computer Use on again during that turn does not end the stop.
`bun run test:computer-use-side-thread` checks that only a change from on to off sends the stop.

A stop stays on the host. A joined server's agent uses the server's display, which the client user
does not see. The chat Stop of the client already stops that turn through the Team API. A client
tray item would need a new Team API capability for a display that the client does not show.

The pinned driver is 0.91.1. On Windows, drivers before 0.76.1 wait with no limit for the app to answer
a click on an element. An app that does not answer holds the driver's one input lane, so each later
click or key also times out after 150 s (#35846). Since trycua/cua#9434 the click waits at most 4 s.
`invoke_menu` still has no limit (#19136).

On Windows, Chromium stops drawing a page while other windows cover its window. A tab that is selected
in that state was never drawn, so `get_window_state` returns a picture with the toolbar and a blank page,
and no error (#36294): drivers 0.52.9 to 0.84.1 try another capture only when almost the whole picture is
black. `launch_app` turns this Chromium behavior off, but not in a browser that the user started. The
`screenshot` action of the OpenBot browser is correct for a shared tab also while the window is covered. After `bring_to_front`, the
window picture stays blank until Chromium draws again, which took up to 1 s on Windows Server 2025. So the
Windows agent instructions, and the turn note for a shared Windows computer, tell the agent to look at the
picture first, to use these two ways, to try the last one twice, and never to send a blank picture. From
0.84.0 the driver marks the accessibility tree of such a window as possibly stale, but not the picture.
When a pinned driver also reports it for the picture, the rule can go.

On Windows, drivers before 0.84.0 can stop with `0xc0000005` in `uiautomationcore.dll_unloaded`
(#32414, upstream trycua/cua#9664). They join COM only on worker threads that end after 10 s without
work. Windows then unloads the UI Automation library, and the end of the agent's session releases
saved elements into it. Since trycua/cua#9999 the driver holds COM for the life of the process.

On Windows, drivers before 0.84.1 start `powershell.exe` each time they read the arguments of the user's
Chrome or Edge. One check of a tab reads them twice. Each input action checks the tab 3 times and a page read
checks it once, so a click, scroll or hover took 3 to 5 s (#40359). Since trycua/cua#9764 the driver asks
Windows directly, and starts PowerShell only when that fails.

On Windows, an app that does not support display scaling draws its window at 100% size, and Windows
enlarges it only on the screen. Drivers before 0.84.0 put that small drawing in a picture of the full
window size. At 125% the app filled 80% of the picture, the rest was black, and a click on a point of the
picture landed too near the top left corner (#12506, upstream trycua/cua#9832). Since trycua/cua#9998 the
driver scales the drawing to the window size, so a point in the picture is the same point in the window.

On Linux, drivers from 0.84.0 refuse each agent input while a password or permission window (polkit, a
keyring, `pinentry` or `ssh-askpass`) is on the screen, in every app, and also when they cannot list the
windows (upstream trycua/cua#9976). Reads still work. The refusal names the window and tells the agent to
leave it to the user. Input works again when the window closes. The driver cannot see the password dialog
of GNOME Shell.

On KDE Wayland, the driver lists windows from the accessibility bus. A program with no window gets a
placeholder there: 0x0, `is_on_screen: true`, and a `window_id` equal to its pid. KDE always runs its
password helper, `polkit-kde-authentication-agent-1`, and often its wallet service, `ksecretd` or
`kwalletd6`. The driver counts such an idle helper as an open prompt and refuses each click and key press
(#42036, #42863, drivers 0.84.0 to 0.88.0). Agents then told the user that a password prompt was open.
`withPasswordHelperLead` (`src/main/cua-driver-structured-text.ts`) puts text before such a refusal, only
on KDE Wayland: the agent reads the entry of every password helper in `list_windows`. The driver names only
the first helper in its list: with an idle `ksecretd` and a real polkit prompt, it names `ksecretd`. A
width and a height of one of them mean a real prompt, and the user answers it. When all are 0x0, the agent
says that it sees no open prompt, and asks the user to look at the screen and to do the step by hand. A
real window can also be 0x0 in that list, so the text does not say that no prompt is open. The refusal is
the same for the idle helper and for a real prompt, so the text asks for a new `list_windows` after each
refusal and when the user asks later. With "once" in the text, agents used the 0x0 of an earlier turn when
a real prompt had opened in the same chat. The input stays refused, and the refusal of the driver does not
change. Do not turn on the KWin window list of the driver (`cua-driver kwin-capture on`) as a way around
this: with it, a window or screen picture crashed KWin 6.8.4 on a computer with no GPU, and other apps with
the same driver share the setting. `bun scripts/computer-use-locked-screen-e2e.ts` checks the answers.
Remove the text when the pinned driver does not count a helper with no window.

Since 0.79, `cua-driver mcp` first sends a versioned `session_begin` and then sends JSON-RPC on that
connection (the v1 lane). The tap relays the versioned `session_begin` to the daemon, forwards the
daemon's `SCM_RIGHTS` shared-memory file descriptor on macOS and Linux through `koffi`
(`src/main/cua-driver-unix-lane.ts`), and then parses each v1 JSON-RPC request and `{q, reply}` answer
so tray "Stop", the highlight, tool filtering, foreground rules, locked-screen stripping, stuck-input
watching and session revival all work on the v1 lane as well as the earlier `call` line protocol.
When you pin a newer driver, run `scripts/computer-use-stop-e2e.ts`, `scripts/client-computer-use-e2e.ts`
and `scripts/cua-driver-foreground-input-e2e.ts` first. Give the first two an X server that does not
reset (`xvfb-run -s "-screen 0 1280x1024x24 -noreset"`), because 0.84.1 can close its last X11
connection between two calls.

On macOS, drivers 0.52.9 to 0.84.1 keep no screenshot frame after a read that ends in
`ax_window_unresolved`: the window exists, but no accessibility window claims it, as with Premiere
Pro. Every pixel action on that window is then refused as `window_never_read`, also in the
foreground, and a new full read does the same again (#14480, upstream trycua/cua#6755). A
screenshot-only read (`include_accessibility_tree: false`, `include_screenshot: true`) has no
accessibility result to fail, so the driver keeps its frame. `MACOS_COMPUTER_USE_TURN_NOTE`
(`src/backend/agent/client-computer-tools.ts`) names that read for a shared Mac. When a driver release with
trycua/cua#8117 is pinned, the rule can go.

Drivers 0.52.9 to 0.84.1 read an empty `screenshot_out_file` as a file path: `get_window_state` then takes a
screenshot also with `include_screenshot: false`, fails to write the PNG to `""`, and fails the
whole read, accessibility tree included (#18369). Some models send `""` for each optional string. So
the tap reads every request line on every platform and removes `screenshot_out_file` when it is
exactly `""`, from a direct `get_window_state` call, from each `get_window_state` step of a
`run_steps` call, and from its `observe`. A line without that empty field goes to the driver as it
is. When a driver release reads an empty path as no path, the rewrite can go.

On macOS, an app can do a pressed button's action and still return an accessibility error. Preview's
Print button closes the print dialog, sends the job and returns -25205 (#31634). Driver 0.78.0
reports such a press as done when the addressed window closes or a sheet opens over it
(trycua/cua#8432, #9582). When the agent addressed the button of a sheet through its parent window,
that window stays open, and the click still fails with
`AX action failed: AXUIElementPerformAction(AXPress) returned -25205`. An agent that reads a failure
can print or send again. So the tap changes a `click` answer with that text for -25204 or -25205,
and a `run_steps` answer whose failed action step has a message that ends with it. `run_steps` puts
a note before the text when it found a stale element again (`…, but: AX action failed: …`) or sent
the step again in the foreground (`…, and the foreground retry failed: AX action failed: …`). The
answer stays an error with the driver text, and gets `code: "effect_unconfirmed"`, the `ax_error` and the
`error.computerUse.pressUnconfirmed` text: the press may have worked, so read the window and check
the result before you press again. Other errors and tools go to the agent as they are. When a pinned
driver reports an unconfirmed press itself, the rewrite can go.

On macOS, the driver opens a Finder folder on the AppKit main queue. With `--no-overlay` its main
thread never runs that queue, so `launch_app` for Finder with a folder in `urls` always fails after 5 s
(#6165, trycua/cua#7613, drivers 0.34.0 to 0.86.0). So the tap holds such a call, opens the folders with
`/usr/bin/open -g -b com.apple.finder` and sends the call to the driver without `urls`
(`src/main/cua-driver-finder-folders.ts`). `-g` keeps Finder in the background, as `launch_app` does. The
driver then answers with the Finder pid and windows. The call goes to the driver unchanged when a
target is not a folder, is an app bundle, or `open` fails. When a pinned driver runs its main queue with `--no-overlay`, the repair can
go.

On macOS, the driver sends no press and no `set_value` to a control that reports `AXEnabled=false`, and
answers `element_disabled`. Some apps report this for controls that work: the Input slot of Logic Pro
does, and a press opens its menu (#39154). A button that is really disabled also lists `AXPress`, so no
attribute separates the two. Drivers 0.78.0 to 0.86.0 have this rule. `withDisabledControlLead`
(`src/main/cua-driver-structured-text.ts`) puts text before the driver message of a `click`, a
`set_value` or a `run_steps` answer, and replaces the driver's `hint` and `next_call`. The driver's advice
stays in the message, because it is right for a control that is really disabled. When the control
looks usable in the picture, the agent calls `bring_to_front`, clicks the control once by `x,y` with
`delivery_mode: "foreground"`, and reads the desktop before another click. A click by position does not
read `AXEnabled`. `bring_to_front` comes first, because driver 0.78.0 gives the front back 40 ms after a
foreground click, which can close a menu, but not when the window was already in front. If that click
does not work, the agent asks the user. The answer stays an error. The text does not change when the
driver asks for a foreground retry, because an app can disable a control only while it is in the
background. Windows and Linux answers have other text and do not change. The click was not tested with
Logic Pro. Remove the text when the pinned driver presses such controls.
`bun scripts/computer-use-locked-screen-e2e.ts` checks the answers.

On GNOME Wayland, a GTK 4 menu button shows as two elements with the same name: a `button` with no
action, and in it a `toggle button` with the action `click`. Driver 0.78.0 has no action to run on the
outer one, so it tries an X11 click with the window number of GNOME as an X11 window ID, and answers
`AT-SPI element click failed: X11 error` for `GetWindowAttributes` (#40208). `withUnsentClickLead`
(`src/main/cua-driver-structured-text.ts`) puts text before the driver message of a `click` or a
`run_steps` answer: no pointer click was sent, and the agent can click the toggle button once when the
window shows one. It matches only `sequence: 1`: the driver asks for the window before it sends the
click, so a later request can fail after a click. The same error can come from another element with no
action or from a closed window, so the text does not say that a toggle button is always there. A row
of a GTK 4 list has no action and no toggle button. For it, the text names one click by `x,y` with
`delivery_mode: "foreground"`, which the driver sends through the desktop portal. Drivers
from 0.83.0 send no X11 request on Wayland. They refuse the click with `background_unavailable`, or with
`foreground_unavailable` in the foreground, and do not name the toggle button. The same lead covers these
answers, and removes the driver advice to try the element again in the foreground. The background text also
comes for a click by `x,y` and for typing, where that advice is correct. So it gets the lead only for a
click with no `x,y`, or for a failed `click` step that names its element.
`bun scripts/computer-use-locked-screen-e2e.ts` checks the answers.

When the target app opens a menu, the driver refuses all later input of the same request with `input
interrupted: target opened a menu` (#41401, drivers 0.84.1 to 0.91.1, not 0.78.0). One `run_steps` is one
request, and `invoke_menu` is not available there. When the window was already in front, the menu stays open
and a separate call can choose the item. When it was not, Windows can close the menu, and the text also covers
that. `withStoppedInputLead` (`src/main/cua-driver-structured-text.ts`) puts text before the driver message:
what happened, do not send the steps again, read the same window, then choose the item in a separate call with
the same `pid` and `window_id`, or with `invoke_menu`. The desktop picture is only the second choice: it is
scaled, and an agent that used it first missed the item. The code reads the report of each step, not the
text, so a page that shows the same words does not match. The driver can put text before the reason, or the
click position after it. OpenBot does not send the remaining steps itself, because a click that was planned
before the menu opened can hit a wrong item. Remove the text when the pinned driver continues after a menu.
`bun scripts/computer-use-locked-screen-e2e.ts` checks the answers.

When the target window was not in front, the driver only borrows the focus for a foreground `run_steps`
(#43512, drivers 0.84.1 to 0.91.1, not 0.78.0). It ends that focus after 250 ms without input,
or after 2 s in total, and refuses the next input with `input interrupted: borrowed focus expired`. But
`delay_ms` can be up to 2000, so a list with a longer wait stops after its first step. A window that is
already in front has no such limit. `WINDOWS_COMPUTER_USE_TURN_NOTE` (`src/backend/agent/client-computer-tools.ts`)
tells agents the limits on a shared Windows computer: short foreground `run_steps` lists with short waits
(`<=5`, `delay_ms <=100`), or `bring_to_front` first. After a stop, `withStoppedInputLead` puts text before the driver message on every
platform: do not run the list again, read the window, then call `bring_to_front` and send only what is
missing. The failed step can be partly done, because the 2 s limit also applies while the driver types. Other
`input interrupted` reasons, such as a user who changed the window, keep the driver message. OpenBot does not
bring the window forward by itself, because the window of the user does not come back after that. Remove both
texts when the pinned driver keeps the focus during `delay_ms`.
`bun scripts/computer-use-locked-screen-e2e.ts` checks the answers.

On X11, the driver sends foreground input only to a window that is the active window (`_NET_ACTIVE_WINDOW`)
and has the keyboard focus. When only one of the two is true, it does not bring the window forward, and
refuses the first input with `foreground_unavailable: focus left the guarded window` (#44974, drivers 0.84.1
to 0.88.2). This occurs on a desktop with no window manager, and for an active window without the focus.
`FOCUS_LEFT_LEAD` puts text before the driver message: read the window, call `bring_to_front`, and send the
missing action once more. This repairs the second state only. After a second refusal, the agent uses `scope:
"desktop"`, which has no such check, so it must first see the control in the desktop picture. Desktop input
goes in separate calls: a `run_steps` call gives its `pid` and `window_id` to each step, and the driver
refuses the step again. OpenBot does not raise the window or send the input again itself, because the driver
cannot say that nothing was sent. Remove the text when the pinned driver brings such a window forward.
`bun scripts/computer-use-locked-screen-e2e.ts` checks the answers.

On Windows, `launch_app` waits 15 s for the shell to start the app (#42740, drivers 0.84.1 to 0.91.1). Then
the driver stops waiting, but it cannot cancel the launch: the app can be open already, or open later. Its
error still says `aborted` and names a missing handler, so an agent could launch the app again and open it
twice. When the driver runs as administrator, a helper process starts the app. The driver ends the helper
after 12 s and says `the standard-user launch helper did not finish within 12s`, but an app that the helper
started stays open. The driver reads only the first line of the helper, and expects the process ID there
(#46284, drivers 0.73.7 to 0.90.0). If that line is different or missing, the driver says `the standard-user
launch helper exited with code 0x0 without a result`, also when the app is open, and `kill_app` then refuses
that app. `withUnfinishedLaunchLead` (`src/main/cua-driver-structured-text.ts`) puts text before
these three driver messages: the result is unknown, call `list_windows` before another launch, and leave a Windows
prompt to the user. The answer stays an error, and a `launch_app` answer gets `code: "effect_unconfirmed"`
and `retryable: false`. When the tap changed a bare
`.exe` name to another target, it sends the first call again only when the driver started nothing
(`launchStartedNothing`), so not after these messages. Other launch errors do not change. The text
starts with the advice, because the finish check reads only the first 240 characters of a result. An agent
on a shared computer gets the text from the OpenBot on that computer. Remove the text when the pinned driver
reports an unknown result itself. `bun scripts/computer-use-locked-screen-e2e.ts` checks the answers.

On macOS, the driver reads a native field back after `type_text`. When the field shows no change for
500 ms, it answers `type_text_incomplete` with `delivered 0`, `retry_from_character: 0` and "retry only the
remaining suffix". The count is not a fact: a window that is hidden or on another Space can show the
text only when it is visible again (#7238), and an agent that obeys types the text again. Drivers before
0.84.1 also send the whole text a second time by themselves (trycua/cua#9675). So
`withUnconfirmedTyping` (`src/main/cua-driver-structured-text.ts`) changes such an answer, direct or in a
failed `run_steps` step. It stays an error, gets `code: "effect_unconfirmed"` and `retryable: false`, and
loses `delivered_chars` and `retry_from_character`. The text says that the keys were sent and that the text
can arrive late or twice. The driver's own next step, another `get_window_state`, shows an empty field for
a hidden window, and agents then typed again (7 of 26 Haiku agents). So the text, the `hint` and the
`next_call` name `list_windows`: when `is_on_screen` is false, the agent calls `bring_to_front` and reads the
window. When it is true, the app stays where it is, and the agent types only what two new reads of the
visible window show as missing, one after the other. The text says that a read from before the typing
does not count, because 2 of 55 Haiku agents counted it and typed the text twice. When the window does
not become visible, the agent asks the user. The `next_call` has only the pid and the session, because
`list_windows` refuses a `window_id`. The answer starts with the rule not to type or set the text again
while the window is hidden. The finish check (`src/backend/agent/finish-check.ts`) sees only the first
240 characters of a failed step. When the rule came later, the check told an agent that had stopped
correctly to type again. So the rule stays first, also before the earlier steps of a `run_steps` answer,
and at most 230 characters long. An answer with
1 or more delivered characters does not change. Drivers 0.78.0 to 0.86.0 answer this way. When a driver
with trycua/cua#9447 is pinned, the rewrite can go. `bun scripts/computer-use-locked-screen-e2e.ts` checks
the answers.

On a Linux desktop where the driver uses its X11 routes (an X11 session, or XWayland without
`CUA_DRIVER_RS_ENABLE_WAYLAND`) and no separate agent display is set, the tap sends every input
call in the foreground. Background input on X11 adds an XInput2 master pointer and keyboard that
drivers 0.52.9 to 0.84.1 keep until the X server exits, and while it exists Chromium and Electron windows,
OpenBot included, get no keys from the user's keyboard (#15359, upstream trycua/cua#7930). The tap
reads which tools take `delivery_mode` from the tool list, sets `delivery_mode: "foreground"` on
calls to those tools and on each `run_steps` step that names a mode, and leaves a request line that
it cannot parse, or that is too long, unchanged. It also removes `parallel_mouse_drag` from the
tool list, because that tool has no foreground route on X11. A `hover` with a
window target can add the pair also in the foreground, and needs no `/dev/uinput`. So the tap refuses such
a call, and a `run_steps` call with such a step, before anything runs, and tells the agent to read the
control with `get_window_state` instead. The agent instructions on that desktop say that the app comes
to the front for each action. `scripts/cua-driver-foreground-input-e2e.ts` runs the real driver behind
the tap on Xvfb and checks that typed text reaches an Electron window, that a window hover is refused,
and that no extra master device appears. When a driver
release fixes trycua/cua#7930, the rewrite and the refusal can go.

Some X11 apps, such as RustDesk and Remmina, hold the keyboard (an active grab). While an app does that,
the driver refuses each key when another app shows an override-redirect window, because that window can be
an open menu that holds the keyboard (`foreground_unavailable`). It skips only the types tooltip,
notification and drag, and windows of 1x1 pixel. OpenBot has two such windows, so on Linux their type is
`notification` (#39273): the highlight overlay, which shows while an agent works, and the browser
background window, which shows while the main window is hidden or minimized. The second one is 1x1, but it
is 2x2 pixels on a display scaled to 150% or more. The same script checks both with a window that holds
the keyboard. Give each new overlay with `focusable: false` on Linux that type too. With no such window, the
driver still refuses keys for an app that holds the keyboard but is not the active window when the call
starts: it cannot know which app holds the keyboard.

On a Linux desktop where the driver uses its Wayland routes (`cuaDriverDrivesWayland`), drivers
0.41.3 to 0.82.1 start one libei worker for each process and hold its Remote Desktop portal session
for the life of the process. When the compositor closes that session, the worker drops the EIS
connection and does not open a new one, so each later click, key or scroll times out with
`foreground_timeout` until the process ends (#10082). When the portal refuses a new session, for
example while GNOME locks the screen, the worker exits and each later input fails with
`libei worker channel closed` or `libei worker reply channel closed`. The tap marks each input call,
also a `run_steps` call with an input step, and reports its answer to the runtime as worked, failed,
lost (`foreground_timeout`, or a libei or EIS error) or dead (a closed worker channel).

The runtime restarts the driver 1 s after the answer goes to the agent, in two cases:

- A lost input after an input worked in this process, when the driver's portal restore token
  (`cua-driver/libei-persistent.token` in the config folder) was written after this process
  started. The driver writes a new token after each start that the user or a saved grant allows,
  so this process has a live session and no consent dialog can be open. A token from before the
  process can be revoked, and then a click can time out while the dialog is open: a restart would
  close it. After a restart, the runtime waits for a working input before it restarts again.
- A dead worker, when a token exists. The portal request has ended, so no dialog is open. A
  dead-worker restart can come 60 s after the last restart, and each one doubles that gap, up to
  30 min. Only a token that the driver wrote again after the last dead-worker restart, which proves
  that a new portal session started, sets the gap back to 60 s. A working input does not: an
  element click works through accessibility also while the worker is dead. Thus a locked screen
  does not restart the driver on each click, and input comes back after the unlock. When the user
  cancels the dialog of a revoked grant, the dialog comes back less and less often.

The new process reads the saved token, so no consent dialog shows while that grant is valid. The
restart closes active Computer Use connections, as above, so the agent gets Computer Use back after
the tool refresh, usually in its next turn. The driver does not resend the failed action.
`scripts/computer-use-wayland-input-restart-e2e.ts` checks these rules with a fake driver. When a
driver release opens a new portal session after a lost one, the restart can go.

iPhone Mirroring (`com.apple.ScreenContinuity`) drops the window routes of drivers 0.52.9 to 0.84.1 on macOS 26,
and the driver answers `unverifiable` (#14837). A background click stamps the screen point, which
the mirror does not map to the phone (upstream trycua/cua#4920; #5492 changes this only on macOS 27).
A foreground window click is posted to the pid, and the mirror takes no pid-posted tap. Only the
desktop scope reaches it: a click and a scroll at a `get_desktop_state` point go through the global
HID queue, and a scroll first posts real `MouseMoved` events at the point. So the macOS agent
instructions name the desktop scope for iPhone Mirroring, with `bring_to_front` before each click
or scroll, because desktop input goes to the window in front. `get_desktop_state` captures only the
main display, so the agent first moves a mirror on another display there. The mirror samples
HID report state and misses a press shorter than one report, so the daemon gets
`CUA_DRIVER_CLICK_GAP_MS=60` on macOS, in place of the driver's 28 ms. oh-my-pi holds 60 ms and
mirroir-mcp 50 ms for the same reason. A longer hold also suits an `NSButton` tracking loop, which
the driver's own note says can miss a shorter one. When a driver release fixes the window routes,
the rule can go.

### Windows clicks with no window picture

A pixel step of `run_steps` needs a picture of its window. When the session has none, the driver
refuses the step and then reads that window by itself, with the full accessibility tree
(`Recovery::after` in the driver's `batch_tools.rs`, 0.73.7 to 0.85.0). On Windows, one call asks the
app for the whole tree, and an old app can stop responding to it (#37749, upstream trycua/cua#10233).

So on Windows the tap keeps, for each driver session, the windows whose last read returned a picture.
It adds `observe: { include_accessibility_tree: false, include_screenshot: true }` to a `run_steps`
call that points at another window by `window_id`. The driver then returns only the picture that the
step needs. The tap does not change a call that has its own `observe`, or a step that is not input or
that finds or checks an element. When the tap is wrong, the agent gets one more picture. A read that the agent asks for does not change. When a
pinned driver takes only a picture here, the rewrite can go. Check it with
`bun scripts/computer-use-locked-screen-e2e.ts`.

### Windows clicks on elements of an older accessibility tree

The driver reads LibreOffice windows, and floating windows that are layered, never active and tool
windows, through MSAA, not UI Automation. It reports `degraded_reason: msaa_fallback_partial` for such a
read. A background click on an element of that read raises the window, moves the real pointer, sends the
click with `SendInput`, and puts the pointer and the windows back (`click_raised` in the driver, 0.73.7 to
0.90.0, #46114). In Wine, with another window in front, drivers 0.84.1 to 0.88.0 often clicked that
other window. The answer still said that the click was sent in the background.

So on Windows the tap keeps the IDs of the snapshots with that reason. The driver numbers all snapshots
with one counter. The tap does not send a background `click` on an `element_token` of such a snapshot,
and refuses the complete `run_steps` list when one step is such a click. The answer starts with
`background_unavailable`, says that nothing was sent, and tells the agent what to do when nobody uses
the screen or the user agrees: call `bring_to_front`, then send the click with
`delivery_mode: "foreground"`. `bring_to_front` comes first, because the driver gives the front back to the user's
window after a foreground click. LibreOffice then closes its open menu, and a click on an item of it
does nothing. Foreground clicks, clicks by position and other actions do not change. The tap does not
see a step that names its element by role or name, or a click in `run_script`.
`bun scripts/computer-use-locked-screen-e2e.ts` checks the answers. Remove the refusal when the pinned
driver refuses such a click or sends it without the pointer.

### Pictures while Windows is locked

On Windows, the driver copies the area of a window from the screen when it cannot capture the window
itself. It marks that picture with `screenshot_composited`. While Windows is locked, the copy can show
the lock screen (#36280). No driver release checks the lock for a window picture, up to 0.84.1.

Two driver tools can return a window picture: `get_window_state` and `run_steps`. The tap reads the lock state from Electron (`powerMonitor.getSystemIdleState`)
before a call to one of them and again at its answer. Electron also reports `locked` while the screen
saver runs. When Windows is locked at one of the two times,
`withoutLockedScreenPicture` (`src/main/cua-driver-locked-screen.ts`) does this:

- It removes a marked picture with its size and file fields, and tells the agent that the computer is
  locked. The window text and the snapshot stay. A read that has only the picture becomes an error.
- It says that a file from `screenshot_out_file` has the same problem. It does not delete the file.

Another picture with no mark shows the app's own pixels and stays. `get_desktop_state` and input do not
change, so a scheduled check that reads window text continues on a locked computer. The tap runs on
the computer that has the apps, so an agent on a joined server gets the same answer. Check it with
`bun scripts/computer-use-locked-screen-e2e.ts`. A newer driver can add a tool that returns a window
picture: add it to `WINDOW_PICTURE_TOOLS` when you pin that driver. When a driver release refuses these pictures, the
rule can go.

### Windows with no controls on Linux

The native Save and Open windows of an Electron app have an X11 window, but the app does not give them to
the accessibility service. On X11, drivers 0.73.7 to 0.86.0 then take the only accessible window of the
app for each window ID. So `get_window_state` of the "Save As" window returned the controls of the main
window, marked complete (#39548, upstream trycua/cua#6936).

On Linux, `WindowControls` (`src/main/cua-driver-window-controls.ts`) keeps the titles of the windows that
the driver answers name. When every top row of a window tree has the title of a different known window of
the same process, it removes the tree, the elements and the snapshot ID. It marks the read as incomplete
and tells the agent to act from a picture of the window. A later read that has only changes gets the same
answer, because it has no top row.

Two different titles alone prove nothing: Chromium can add a browser or profile name. The driver can also
return the trees of all windows of the process, with the right one among them. So the rule keeps a tree with
a top row that it does not know, a tree that has the window as a dialog inside it, a title that the window
had just before, and an open menu (`popup`). It does not find a dialog that has the same title as the main
window, or a first read whose `query` matches nothing, because that answer has no top row. Check it with
`bun scripts/computer-use-locked-screen-e2e.ts`. When a pinned driver includes trycua/cua#8374, the rule can
go.

### Agents of a joined server

An agent of a joined server can use Computer Use on the member's desktop through `user_computer`
(`client-computer-use-v1`, see [Agents on the member's computer](integrations.md#agents-on-the-members-computer)).
`RemoteComputerUse` (`src/main/client-computer-use.ts`) opens one driver client for each server agent,
on the tap socket of the session ID `remote:<serverId>:<agentId>`
(`CuaDriverRuntime.computerUseAddress`). The tap thus lists it with the local sessions, and the rim,
the cursor, the press rings and the name tag work the same. The name and the color come from the
command; the highlight and the tray read them with `label`. A remote session also keeps the display
awake while it is active. Stop in the tray ends the session and the next call asks again.

The tap ID stays the same for the agent. Each new driver client gets a fresh session
ID. The driver rejects input on an ID that received `session_end`. The tap removes
that ID from the active set. This lets Glide close the driver session after three
idle seconds and resume work on the next request, even if the previous connection
is still closing.

### Agent display on a server

A self-hosted server and the container start two Xvfb displays, and name the agent display in
`OPENBOT_AGENT_DISPLAY`. The agent display has a white root (Xvfb `-wr`), because remote desktop
shows a black root as if no video came. `xsetroot` gives it an arrow pointer, because the default
"×" of an empty display looks like an error, and `-noreset` keeps the arrow.

`scripts/hosting/openbot-desktop` starts Openbox on the agent display, with the configuration and
the flat light theme in `scripts/hosting/desktop/`. Before Openbox starts, `hsetroot` draws the
background: the dark color of the app (`#1a1a1a`) with the OpenBot logo (`desktop/openbot-logo.png`,
the lilac logo with a light name from `@openbot/brand`) in the center, at each display size. Without
`hsetroot`, the white root stays, because a dark screen with no logo looks like no video.

The script also starts a panel (`tint2`, with the settings in `desktop/tint2/openbot-panelrc`): a 32 px
bar at the bottom with the buttons Terminal and Files and the open windows. Without it, users read the
dark screen with the logo as a connection that did not finish. The panel reserves its space, so a
maximized window ends above it. It is below all windows, so a window that asks for the size of the full
display covers it and loses no pixels. A click on a window in the panel focuses and raises that window, and
shows it again when its program minimized it. No panel action minimizes or closes a window. A button
shows only when its program is installed. `tint2` is in `optional-packages.txt`: without it, the display
has no panel, and the menu below stays. Agents see the panel in their screenshots and can click it. The
panel does not start on a boat hosted server, whose desktop has its own.

Windows get title bars, and a click focuses and raises a window. A right-click on the empty screen or
on a title bar opens a menu: Terminal (`lxterminal`), Files (`pcmanfm`) and the open windows. A
maximized window thus does not hide the menu. Openbox takes only Alt+Tab, Alt+Shift+Tab and Alt+F4;
all other keys and mouse actions go to the window, so Computer Use input arrives as before. The
configuration has one desktop and no iconify action, so nothing moves the windows of an agent out of
view. The script starts Openbox and the panel again when they stop. For each of them, it ends when the
display stops or after 5 failures in a row. When the `openbox` package is missing, it starts neither, so
a server with the old package list keeps the bare display.

Programs from the menu run as the service user, as the agents do, so the Terminal item gives a shell
as that user. Remote control of a computer gives this control on a desktop host too, and only the
roles that the owner permits in Server settings › Remote desktop can use input on the display.
Openbox, the panel and their programs get the OOM value (500) and the nice value (10) of agent processes, so
a build in that terminal does not take memory or CPU from main. The labels of the menu and the panel are
in their configuration files and are not translated.

A boat hosted server names its desktop `:0`, and OpenBot
runs on an Xvfb display. Electron keeps its own `DISPLAY`: the built-in browser draws its tabs in
the OpenBot window, and under Xvfb a hidden view gives no capture and no clicks, so OpenBot cannot
only hide its window. On Linux, `agent-display.ts` sets `DISPLAY` to the agent display for the
driver daemon, for Sunshine, and in `agentEnvironment` for every agent process. The driver and
Sunshine open the display that `DISPLAY` names, so a screenshot, an input event and the remote
desktop stream all use the agent display, and a program that an agent starts opens there. The
per-display overlays are OpenBot windows, so with an agent display they are not started: nothing
draws the agent cursor or the rim there. `capture_screen` and `list_capture_sources` use Electron's
`desktopCapturer`, which sees only the OpenBot display, so with an agent display they are not
available, and agents take screenshots with the driver.

`openbot.service` holds the Xvfb displays too, and a stop signals each process of the unit at the
same time. An Xvfb that stops first ends OpenBot before it closes its database. So the unit's
`ExecStop` runs `openbot-hosted-server --stop`: it sends `SIGTERM` to OpenBot only, whose PID the
script writes to `$XDG_RUNTIME_DIR/openbot.pid`, and waits for it. Then it waits at most 10 s for
the main process of the unit, so that `xvfb-run` completes its `xauth remove`. An `xauth` that the
stop signal ended left the `~/.Xauthority-c` lock, and each later start failed after 20 to 40 s.
The start also removes these lock files when no `xauth` of the user runs. The container does not
need this: tini signals only OpenBot.

Because the driver draws no cursor, its motion styles do not apply. The renderer plays the driver's
`adaptive` style itself (`agent-cursor-motion.ts`, a port of the driver's `trajectory.rs`): a Fitts
min-jerk glide with a gentle bow, as "Cursor motion" above says. The tap delays only a `type_text` that waits for another
one and a call that wakes a locked Mac display (see below). The cursor moves independently of the input.
The workflow builder cursor uses the same planner with the regular move duration.

On macOS the daemon gets `CUA_DRIVER_KEEP_DISPLAY_AWAKE=0`, and OpenBot keeps the display awake
itself. The tap starts before the daemon, and the daemon gets the variable only when the tap listens:
without the tap, provider calls go to the daemon directly and OpenBot cannot see them, so the
driver's guard stays on. The driver's own guard holds `PreventUserIdleDisplaySleep` until 600 s after the last tool
call, and `end_session` counts as a call, so the display stayed on for up to 10 minutes after the
agent stopped, against the user's display sleep setting. The tap reports each provider tool call.
`ComputerUseDisplayAwake` (`computer-use-display-awake.ts`) then runs `/usr/bin/caffeinate -d -w
<OpenBot pid>`, the same assertion, from each call. It does not use Electron's `powerSaveBlocker`:
Electron keeps one blocker type for the app, and `prevent-display-sleep` replaces the
`prevent-app-suspension` blocker of Keep this computer awake. With only the display assertion and
the display already off, macOS can idle-sleep and drop remote connections (#20518). `-w` ends the
child when OpenBot exits. When the child ends early, the next call starts a new one. A `turn-completed` event
without `continues` releases it when no turn runs, so the hold stays between the turns of one task, and it is always released 600 s after the last call, as the driver's
guard was. A call outside a turn, such as background provider work, thus keeps the driver's hold
time, and the display never stays on longer than before. The guard exists because display sleep locks the
session, and a locked session gives Computer Use no windows and no input. OpenBot's own
`list_windows` reads for the highlight go to the daemon socket, not to the tap, so they take no hold.

The hold does not turn on a display that is already off. A routine that starts after the display
slept thus found the session locked, and the driver refused with `screen_locked` (#20999). The driver
itself wakes the display only for a display capture, not for a window read or input. So the
first call that takes the hold, when `powerMonitor.getSystemIdleState` reports `locked`, wakes the
display with `caffeinate -u -t 5` and waits up to 2 s for the lock to clear
(`mac-screen-wake.ts`, the same wake as Control Computer, #15706). The tap keeps that call and the
lines after it in the queue of the connection until the wait ends, so the order of requests and
answers stays the same. A Mac that asks for a password stays locked: the call then goes to the driver after
2 s, and the driver's refusal still tells the agent to ask for an unlock. A call from another
connection (another agent) during the wake waits for the same wake. Later calls under the same hold
do not wait again. `scripts/computer-use-display-wake-e2e.ts` drives the real tap with a fake
daemon and a fake lock state for these cases.

A screen saver also marks the session as locked, also when the Mac needs no password, and `caffeinate -u`
does not end it (trycua/cua#5482). Driver 0.87.0 still sent a desktop `hover`, which ended it. From 0.88.0 the
driver checks the lock before each input and state read, so nothing ended the screen saver (#46584). So
`wakeMacScreen` also posts one small `MouseMoved` pair to the HID event tap: some points to the side and back.
It posts only when the session is locked and OpenBot has the Accessibility permission, with no prompt, click or
key. A Mac that asks for a password then shows its password field and stays locked. Control Computer uses the
same wake. An unlocked Mac gets no pointer move.

Every copy OpenBot starts gets `CUA_DRIVER_RS_TELEMETRY_ENABLED=0` and
`CUA_DRIVER_RS_UPDATE_CHECK=0`. OpenBot ships the driver, so its vendor analytics are not something
a user chose, and OpenBot pins the version, so a release check could only offer an update OpenBot
would refuse.

The tap also hides `parse_visual_regions` from the tool list (#22739). The driver offers it in every
build, but it needs the perception extension, which installs only from a catalog that Cua signs, and Cua
publishes none. OpenBot ships no catalog, so the tool always fails, and an agent that saw it used a step on
it. When OpenBot ships a signed catalog with the pinned driver, the tool can show again.

The tap hides `check_for_update` too. Driver 0.91.1 offers it again: it asks GitHub for a newer driver and
gives the agent an install command. OpenBot pins the driver, so an agent must not replace it.

`select_browser_tab`, new in the same driver, can bring the window to the front. So the tap counts it as
control of the desktop, and the input watch gives it the same time limit as a click.

## Remote desktop permission checks and live tests

`RemoteScreenGateway` owns setup checks and live-test session ownership. The optional
`remote-desktop-setup` Team API capability uses separate v4 adapter routes; released codecs remain unchanged.
Diagnostics contain host/account names and permission results and travel only to an authenticated member.
They do not include Sunshine credentials or screen content. The renderer opens macOS settings only through
fixed local IPC actions.

Sunshine checks its own macOS permissions and hosts the temporary native test panel. During a test, native
input is restricted to that panel and tagged for the test. The panel requires both the test tag and the
Sunshine process ID before recording a click or keyboard result. The gateway rejects additional sessions
and display switches during a test and closes the panel when its owning stream disconnects. It does not
interrupt another member's session to start a test.

On a macOS host, each remote desktop session request first starts one shared display hold,
`/usr/bin/caffeinate -d -w <OpenBot pid>` (`caffeinateDisplayHold`, the same hold as Computer Use),
and runs `/usr/bin/caffeinate -u -t 5` to turn on a display that sleeps. `-d` keeps the display on
until no session is open or starting: the gateway ends it after the last session closes, after a
refused or failed start, and at shutdown, also while a setup check runs. A runtime exit while another
request still starts keeps the hold. Before, the host woke the display only when macOS reported the
session as locked, and only for 5 seconds. A display that idle-sleeps with no screen lock is not
locked, and Sunshine then stalls in the VideoToolbox encoder probe and does not start (#33327). Upstream
Sunshine holds the same assertions while it captures (LizardByte/Sunshine#5338), but the pinned build
is older. The lock check still runs after the wake, so a Mac that asks for a password still gets
"The Mac is locked". `scripts/remote-desktop-stale-slot-e2e.ts` checks a sleeping and a locked Mac with a
stand-in for the runtime.

Local tests use a temporary HTTP listener bound to `127.0.0.1`, without publishing the host or requiring an account. The same single-use viewer grant and cookie checks protect it. The gateway owns the listener and closes it with the test session; its lease expires after three minutes. Local test IPC can address only sessions created for this purpose.

A local video-only test can run without native diagnostics. Its viewer iframe is inert and excluded from keyboard focus; it does not start a native input test or report input success. Local loopback test cookies use HttpOnly, Secure and SameSite=None so the embedded viewer works across the app origin.

A server on the same computer (`thisComputer`) has no remote control button, no **Remote control** row
and no live test in the app, the same as the first server: its stream would show the app inside itself.
Its permission checks and its role policy stay, because other members can control the computer.

When the host or the viewer proxy refuses the viewer page or `stream.html`, `remote-viewer-refusal.ts`
answers with an empty page that posts the `error` viewer state to the app after its load event. The app then
shows the error at once and does not wait for the 60 s limit. Other refused viewer files stay plain text.

A paste in the viewer puts the member's text on the host's clipboard, and then presses the host's
paste keys. Moonlight sends Cmd+V or Ctrl+V as keys and cancels them, so the browser fires no paste
event and the host pastes its own clipboard. The gateway puts its own script into Moonlight's
`stream.html`. The script keeps the member's paste key from Moonlight, reads the paste event, and
posts the text to `moonlight/openbot-clipboard`. Both routes are under `moonlight/` because the
released Team API adapters forward only that family of viewer routes. The same viewer cookie or
WebRTC session check protects them, and the clipboard route refuses a request from another site.
At the paste event, the script presses the host's paste modifier, Cmd for a macOS host or Ctrl for
other hosts, and releases the member's other held modifiers except Shift. A Win or Super key
released with no key between would open the host's Start menu or Activities. After the upload, the
script presses V. Text that the host
already has from an earlier paste is not sent again, so a copy made on the host stays on its
clipboard. A host with no clipboard writer serves neither route.

The same script watches the stream. Moonlight's viewer says "connected" when the video track
arrives, before a frame, and neither Moonlight Web nor Sunshine can lower the rate during a stream.
On a connection slower than the stream, each lost frame makes the streamer wait for a full frame,
which the connection loses again, so the picture stays black or frozen (#11271). The script counts
the frames that the browser decodes (`framesDecoded` of Moonlight's peer connection). Sunshine
sends at least half the frame rate, also for a still screen, so no frame for 20 s is a stall, or
50 s before the first frame. Until the first frame, the script sends `connecting` again directly
after Moonlight's early "connected", so "Connecting…" stays over the black picture and the 60 s timer
of the desktop and phone viewers starts again. The first frame sends `connected`. The script judges only while
the page shows, a peer connection is up, and the browser reports video. Chromium shows no
`inbound-rtp` video entry until the first video packet comes, so before the first frame, a host
that can switch to the software encoder (see below), or a connection with a TCP relay, does not need
video to stall. That stall comes
after 40 s, not 50 s: the desktop and phone viewers offer Retry 60 s after the page load, and a Retry
before the report would use the same encoder again. The script then reports `error`
with a text that says the connection is too slow, and `connected` again when frames come back.
When Moonlight already reported its own error, such as for a host that stopped, the script stays
quiet, so that text stays and the quality does not change. In the desktop app and the browser, a
stall also sets Moonlight's `bitrate` and `fps` to the phone app's Data saver values (3 Mbit/s,
30 fps) for the streams of that server in the next 24 hours, so Retry shows a picture. The key holds
the server ID, because one viewer origin shows all joined servers. The phone app keeps the quality
from its menu.

ICE keeps a UDP route while its small checks pass, also when the network drops most of the video on
it (#36326). When a session has fewer than 30 frames 12 s after it connected, and no video came or
more packets were lost than received, the script loads the viewer page again. The new peer gets only
the TCP relay URLs (`transport=tcp`, also over TLS) with `iceTransportPolicy: "relay"`. Only the
viewer changes its route: the host keeps its own ICE servers. The new page also asks for
1 Mbit/s and 30 fps, on the desktop, the web client and the phone: with a long delay and some packet
loss, TCP cannot carry 3 Mbit/s and the picture freezes (#41294). This quality stays only in that
session. This happens one time for each session:
a mark in `sessionStorage` tells the new page, and its waits before the first frame are 12 s shorter.
Try again makes a new session, which starts with all routes. A connection with no TCP relay, such as
a private network route, and a live connection test do not change the route: the host closes a test
session when its viewer reloads. When the TCP relay does not connect, the script shows the text about
the slow connection after Moonlight's error, or changes the encoder of a Windows host as below when
neither attempt gave a frame. A slow stream that loses few packets is not restarted.

On Windows, Sunshine reads the paths in its arguments and opens its files with the code page of Windows, but its
C++ library reads the same paths as UTF-8. So a path with a letter outside ASCII, such as a Korean user name, stops
Sunshine at the start (#12444, SunshineStream/Sunshine#3464). `windowsAsciiFolder` (`src/main/windows-ascii-folder.ts`)
gives Sunshine another path to the same state folder: the Windows short name when it is ASCII, or else a junction in
`%ProgramData%\OpenBot-remote-desktop-<pid>-<random>` (#39551). A short name can be missing, or can itself have such
letters. `src/backend/windows-link-folder.ts` makes that private folder in the home folder and moves it, as for the
Gemini CLI, so it keeps the permissions of the home folder. The keys and the pairing data stay in the state folder. When
the junction cannot be made, OpenBot logs a warning with no path and uses the original path.

Windows refuses the screen copy with `DuplicateOutput() test failed [0x80070005]` when it is locked or
shows an administrator prompt, but also when the screen is only off (#39950). Sunshine then turns the
screen on, waits 500 ms and tries again. It prints `Failed to locate an output device` only when that
try fails too. So the host stops Sunshine and tells the user to unlock Windows only after both lines, in
that order. A locked computer still gets this answer in about 2 s, not after three starts of 20 s.
`scripts/remote-desktop-stale-slot-e2e.ts` checks both cases with a stand-in for Sunshine.

A Windows host lets Sunshine pick a hardware encoder, and some hardware encoders
(AMD AMF on some drivers) pass Sunshine's start probe but never send a frame that the viewer can
decode (#14210). When no frame came before the stall, the viewer is the only session of a Windows
host, and that host does not use the software encoder yet, the text says that the next connection
uses a different video setting, and the script sends `noPicture` with the `error` report. Moonlight
usually ends such a stream first: when it gets video packets but no key frame for 10 s, it stops
with error -101, and the viewer reports "ConnectionTerminated with code -101" (#27537). Under the
same conditions, the script then sends its own `noPicture` report after Moonlight's report, so the
host and the viewer show the plain text and not the code. The streamer then closes its peer, and 15 s
later Moonlight would report "Changing Peer State to failed" over that text. So after -101 the script
closes the peers of the viewer, which gives no such report. After a `noPicture` report for a stall, a
later Moonlight error does the same and the script sends the plain text again. For a `noPicture` report, the script tells
the parent page only after the host answered, so the marker is saved before the user can click
Retry. On a `noPicture` report, the host writes the `sunshine-software-encoder` marker, with an expiry 7 days later, in the runtime
state folder. Retry closes the only session, so the runtime stops, and the next Sunshine start
writes `encoder = software`. The expiry lets a host go back to the hardware encoder after a false
alarm, such as a slow link, or after a driver update. With more than one session, the host does not
change the encoder: another member may see a picture, and Sunshine does not restart for them.
`scripts/remote-desktop-no-picture-e2e.ts` checks this through the real gateway in a browser. The
host serves this script also when it has no clipboard writer, but then without
the paste part.

The same script also keeps keys from staying down on the host when the viewer runs on a Mac or an
iPad (#3766). macOS browsers often send no `keyup` for a key that is released while Cmd is held.
Moonlight then keeps the key down, and Sunshine repeats it 25 times each second until another key
goes down. The script sends a key pressed with Cmd as a tap: Moonlight gets the real `keydown`, and
then a `keyup` at the next task. When Cmd is released, the script releases each other key that it
still sees as held. When a held key goes down again without `repeat`, the script releases it
first, so the new press reaches the host. A held Cmd shortcut still repeats, because each browser
repeat is another tap. The script reads only trusted events and runs after the paste part, so the
paste key keeps its path. Other viewers do not change.

On Linux, the gateway accepts only an X11 session (`DISPLAY` set, no `WAYLAND_DISPLAY`, and
`XDG_SESSION_TYPE` not `wayland`). Sunshine then runs with X11 capture and software encoding, and
sends input through XTest, so a hosted server under Xvfb needs no uinput device and no extra
capability. On a server with an agent display, Sunshine runs on that display (see
[Agent display on a server](#agent-display-on-a-server)). Linux has no permission checks: an X11 session is ready.

### Host controls

The host owner chooses in Server settings › Remote desktop which roles may start a session
(`owner`, `admins` or `members`; `members` by default) and whether the person at the computer must
allow each session. The section shows for the local server on every platform; the client setup
steps in it stay macOS only. `remote-control-policy-store.ts` keeps both settings in a JSON file in
userData, as the Private network setting does.

Each server keeps its own policy. The owner of a joined server, an extra server on the same computer
included, sets it through the optional capability `host-remote-control-policy-v1`
(`route-host-remote-control-policy.ts`, owner only). The desktop and the web client show the
selector only when the host has the capability. The host also sends `askAvailable`: a host with no
question (an extra server, a headless or hosted server) hides the question switch and refuses to
turn it on. The route checks the role on `sessions`, `setup`,
`test` and `display`: a new display restarts every open stream.

`remote-control-question.ts` asks with a sheet on the main window. A request is refused when
nobody allows it in 30 s, when a revoke or Stop all ends it, or when a client on a direct HTTP
connection drops it. A WebRTC client has no cancel frame, so its question stays until an answer or
the 30 s end. A released desktop client on direct HTTP stops waiting after 15 s. After Allow, the
runtime can take seconds to start; a revoke or Stop all in that time also refuses the request. A
host with no window refuses every session while the question is on. Both refusals are a 403 with a
localized message and no code: every released protocol rejects an error code it does not know.

The gateway's audit events show the sign: a notification at the first stream of a remote session,
and the tray item with the member's name and **Stop all remote control** while the session exists.
A session with no viewer stream for 60 s ends, so a client that leaves without a close does not
keep its slot. The 60 s start again at each viewer request, so a slow first load, a display switch
or a short reconnect keeps the session. A local test session does not count.

An extra server on the same computer (`local-server-child.ts`) runs its own gateway with its own
policy file and no question, tray or notification. Its members are not covered by the desktop's
settings; its owner sets its policy as on any joined server.

### Start of the remote desktop stream

Each request of the viewer goes through the server connection, so each step that waits for the step
before it adds one round trip. The host and the viewer do the steps at the same time where they can:

- `RemoteScreenGateway` opens Moonlight's control socket when it creates the session and sends `Init`
  and `SetTransport` itself (`remote-screen-stream.ts`). It keeps Moonlight's messages until the viewer
  connects. No video starts and no input is possible before the viewer grant is accepted.
- The viewer URL is Moonlight's own `stream.html` (`remote-viewer-page.ts`), not a page that loads it.
  Its script removes the grant from the address and sends it to `authorize` with the stream settings
  (size, frame rate, bit rate). The host accepts the grant and starts Sunshine's stream in the same
  request. Then the page loads the viewer files, reads the role and opens the control socket at the
  same time. Moonlight's code takes over that socket and its messages.
- The viewer still sends `Init`, `SetTransport` and `StartStream`. The gateway drops each one that it
  sent itself. For a page that loads again (`4410`, or a TCP relay) and for settings other than H.264
  with a fixed size, the gateway did not send them, so the viewer's own messages start the stream.
- When a new viewer page takes over a session, the gateway first ends the stream of the page before
  (`endForNextViewer`), so two streams do not share the connection. Moonlight Web has no control message
  for this, and without help it notices the closed page only after up to about 30 s. It stops a streamer when
  it cannot deliver a message to the control socket. So the gateway sends `SetTransport`, which the
  streamer answers with an offer, and closes the socket at once. A streamer that still waits for an
  answer to its last offer sends no new one, so it ends after its own timeout. A control socket that only
  drops does not end the stream, so the picture continues.
- OpenBot's Moonlight patch sends the first WebRTC offer with only the data channels, so the route and
  the encryption are ready while Sunshine starts. A second offer adds the video. The streamer asks
  Sunshine for a full frame when the connection is ready, so the viewer does not have to ask for it.
  The connection is ready before the video, so the stream watch counts its limits from the `track` event.
- The host waits 1 s, not 2 s, for a direct route before it uses a relay, and 0.2 s to 0.3 s for a
  better direct route. A relay address needs one more round trip than a direct one, so a direct route
  still comes first.
- The viewer's own 15 s connection limit no longer covers Sunshine's start, because the connection is
  ready first. So the gateway has a limit of 15 s for each of two steps: from the start to Moonlight's
  `ConnectionComplete`, and from there to the viewer's answer to the video offer. The time in the start
  queue and the load time of the viewer files do not count. After the limit, the gateway sends the
  viewer a `fatalDescription` message, so the app shows the error, and ends the stream. The control
  socket stays open, so the session stays until the user disconnects or tries again.
- The host records a `fatal` or `fatalDescription` message from Moonlight in its log and as
  `moonlight_stream_rejected` in the audit. Its own message after the start limit is only
  `stream_start_timeout`.
- A streamer whose viewer never starts a stream stops with its session. A started stream with no
  connection stops after 60 s.

`HOST_STREAM_DEFAULTS` and the queue sizes must be the same as in Moonlight's `default_settings.js`.
`verify-remote-desktop-runtime.ts` checks this.

### Remote desktop on the phone

The mobile app shows the host's own Moonlight Web viewer, as the desktop app does
(`apps/mobile/src/features/remote-desktop`). The viewer is code from the host, so it runs in a
plain `react-native-webview`, not in an Expo DOM component: the web view has no `onMessage`, loads
only its loopback address, and cannot call the app. The app calls the page with `injectJavaScript`.

- `modules/remote-viewer-proxy` is a native HTTP and WebSocket server on `127.0.0.1` (Swift and
  Kotlin). It answers 404 to a path without the session's random token and reads only HTTP and
  WebSocket frames. `viewer-proxy.ts` sends each request to the host as a Team API request, and
  rewrites `/v1/remote-screen` in HTML and JavaScript as `RemoteViewerProxy` does on desktop. It
  takes only the routes of its own session.
- The viewer's signaling socket goes over the peer's desktop channel. The hidden peer page
  (`remote-desktop-relay.ts`) relays it with the `remote-stream-v1` frames; the browser live view
  reads the same channel and leaves frames of other streams alone.
- The proxy reads the viewer's `viewer-state` reports on their way to the host, so the screen
  knows when the first frame arrives (the desktop's 60 s limit) and whether the video is direct or
  relayed. A failure report does not close the page: after a display change the host closes the
  stream socket with 4410, and the viewer loads again by itself. During a display change the screen
  says "Switching to <display>…" and keeps the old stream's end report. It shows that report, or a
  switch failure, only when the new stream shows no picture within 30 s.
- The app's page script sets Moonlight's `mlSettings` before the page starts: H.264, a stream no
  wider than 1920 px (Fast, 120 fps, 20 Mbit/s; Smooth, 60 fps, 10 Mbit/s) or 1280 px (Data saver,
  30 fps, 3 Mbit/s), and Moonlight's `mouseRelative` (Trackpad mode) or `pointAndDrag` touch mode.
  Sunshine on macOS captures no faster than the display, so Fast sends more frames only from a
  display of 120 Hz or more. The script also puts the app's background in place of Moonlight's blue
  page, which is a `body::before` layer, and hides Moonlight's stats overlay.
- Connection stats is a sheet. While it is open, the page posts Moonlight's stats once a second to
  `moonlight/openbot-phone-stats`. The proxy answers that one path itself and sends it to no host,
  so the page gets no other way to reach the app. Moonlight's WebRTC values named "…Ms" are running
  totals in seconds, so the sheet shows the time per frame from the change between two samples. Copy
  in the sheet's header copies the shown values and Moonlight's raw values.
  OpenBot's patch hides Moonlight's sidebar, so the app adds a key bar above the phone keyboard.
- Typing sends `keydown` and `keyup` of a US keyboard to the document, as the paste script does.
  A character with no key, such as an Arabic letter, goes through Moonlight's `sendText`. Upstream
  Sunshine at our pinned version does not type text on macOS, so OpenBot's patch adds it
  (`src/platform/macos/openbot_text.h`): each character is a key event that carries the text, with no
  modifier keys. A Mac host with an older OpenBot ignores these characters. On a Windows host, all
  characters except Space, Enter and Tab go through `sendText`.
- Zoom is a transform of Moonlight's `.video-stream` element. That element is `position: fixed`, so
  a transform of a parent would move it out of view. Moonlight's page animates every transform for
  0.25 s, so the script turns off the video's transition: each pan step reads the video's place,
  and a place in mid-animation made the view drift. Moonlight maps a touch through the video's
  bounding box, so a touch lands where the finger is.
- Trackpad mode is Moonlight's `localCursor` touch mode: the finger moves the pointer as on a
  trackpad, and Moonlight sends the pointer's position, so the page knows it. While zoomed in, the
  view follows the pointer when the pointer moves near an edge or under the app's bars. A view that
  the fingers moved away from the pointer stays there until the pointer moves. Moonlight's own pointer drawing is hidden, because
  the computer's pointer is in the video. A pinch zooms and moves the view with the fingers; three
  fingers move the view. For a gesture that the view takes, the script calls Moonlight's
  `onTouchCancel`, so a finger that Moonlight saw first does not click. At any zoom, a two-finger
  drag scrolls the computer and a two-finger tap right-clicks.
- Before a session the phone asks for Face ID, Touch ID or the phone unlock. It ends the session
  when the app leaves the foreground, covers the screen in the app switcher, keeps the phone awake,
  and sets `FLAG_SECURE` on Android.

### Codex tool approvals

Codex saves an “Always allow” tool decision only when the MCP server is in a file-backed
configuration layer. A thread configuration alone does not satisfy this check. Before starting or
resuming a thread with Computer Use, OpenBot registers `computer_use` in the Codex user
configuration through `config/batchWrite`. The new entry contains only a placeholder command
(`openbot-mcp`) and `enabled = false`. The write uses the user layer's version, and an existing entry is left unchanged.
OpenBot does not save the driver socket, environment, or credentials in that entry.

All Codex chats of an account share this file, and Codex merges it again with the settings of each
open chat before a model request. An entry with both a `command` and a `url` stops the chat with
"failed to load workspace requirements: invalid data". So the form of an entry depends only on the
saved type of the server, never on the agent: a local server is always a `command`, and Codex starts
it without OpenBot's paging relay. The form still changes when the user changes the saved type. A
chat does not carry OpenBot's turned-off entries of servers that it does not use.

The thread configuration enables the running driver and supplies its current command, arguments,
and environment. It also carries the saved per-tool settings, including `set_value.approval_mode`.
Saved tool settings are also in the session fingerprint. When an approval changes, the next turn
replaces a loaded provider session that holds the old policy.
An agent with Full access does not ask: OpenBot accepts each Computer Use tool consent once and
saves nothing, as it does for other MCP tools. A Workspace only or Ask first agent shows the card,
and Codex keeps "Always allow" per tool and per provider account.
When Computer Use is off for the agent or the driver is unavailable, the thread keeps the saved
entry disabled. A registration failure stops the thread with steps to repair the configuration or
turn off Computer Use. The application-access questions from the driver still use their existing
approval flow.

### Codex's own Computer Use and browser plugins

Codex loads its bundled Computer Use plugins by default (`computer-use@openai-bundled`, which starts
`node_repl` and `cua_node`, and `unified-computer-use@openai-bundled`, which gives `cua_repl`). It also
loads browser plugins: `browser`, `chrome`, `chrome-dev` and `chrome-internal` (all `@openai-bundled`),
and `browser@openai-curated-remote` (the Browser connector `connector_openai_browser`, Codex 0.172).

Every Codex session sets `plugins.<id>.enabled = false` for all of them in the thread configuration,
also for an agent with Computer Use on. The browser part of these plugins needs a browser access host
that only the ChatGPT desktop app gives to the sessions that it starts. In an OpenBot session, each
browser call fails with "The browser access host is unavailable" (openai/codex#57641), also through
`cua_repl`. Their skills can also tell the model to write a `::browser-complete{title="…"}` line, which
only the Codex apps read. Agents use the OpenBot browser, the user's Chrome through the OpenBot
extension, and OpenBot Computer Use (`computer_use`), which stays for an agent with the setting on.
The thread value wins over the user's own Codex file. Codex (0.160 to 0.170) does not read
`features.computer_use`, so OpenBot does not use it.

A loaded session keeps the plugins of its start, so the session fingerprint has the value
`codex-computer-use-off`. A session that started with Codex's own Computer Use on is replaced once at
the next turn, with the usual handoff. Other sessions keep their fingerprint: a resumed session gets
the new browser value, and is not replaced.
