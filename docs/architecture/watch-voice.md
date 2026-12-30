# Live voice on the watch

The user talks with an agent or a channel from the Apple Watch or the Wear OS watch. The phone runs the
voice call. The watch is the microphone, the speaker and the screen of that call.

The voice settings, the voice models and the provider keys are on the phone. So the watch speaks with the
reply voice that the user chose (Supertonic, ElevenLabs or the voice server), or with GPT live or Gemini
live when that is on. The watch keeps no key, no model and no recording.

The phone must be reachable. The direct link of the watch (see [Apple Watch direct link](watch-relay.md))
carries small sealed requests, not audio. The watch checks the phone when the user taps **Talk**, before it
asks for the microphone, and says that voice needs the phone when it is not reachable. Other screens do not
need the phone and do not check it.

## Parts

| Part | iPhone and Apple Watch | Android and Wear OS |
| --- | --- | --- |
| Audio of the call on the phone | `modules/speech/ios/RemoteVoice.swift` | `modules/speech/.../RemoteVoice.kt` |
| Link on the phone | `modules/watch/ios/WatchVoiceLink.swift` | `modules/watch/.../WatchVoiceLink.kt` |
| GPT live audio | `modules/watch/ios/WatchLivePeer.swift` | `modules/watch/.../WatchLivePeer.kt` |
| Link, audio and screen on the watch | `targets/watch/Voice*.swift` | `wear/.../voice/`, `wear/.../ui/VoiceScreen.kt` |
| Call session (JavaScript) | `src/features/watch/watch-voice-sync.tsx` | the same |

The paths are in `apps/mobile`. The control messages are in `packages/contracts/src/watch-voice.ts`.

## Call

1. The watch checks the phone. The Apple Watch sends an empty voice message, which also starts a closed iPhone
   app, and waits up to 15 seconds for the answer, because `isReachable` can stay true for some time after the
   phone is gone. It stops after 3 seconds when `isReachable` stays false. Wear OS needs a nearby node: a phone
   that only the Google cloud connects is not enough. Then the watch asks for its microphone permission, opens
   its audio session and sends `start`.
2. The phone checks the agent or channel, the access of the user and the reply voice. It starts the global
   voice call (`beginVoiceCall`) with `audio: "watch"`. The mode is GPT live or Gemini live when that is on
   and the server has it, else the phone voice.
3. While a call with `audio: "watch"` runs, the speech module reads the microphone of the watch in the
   place of the phone microphone, and sends the reply to the watch in the place of the phone speaker. The
   phone microphone stays closed and the phone makes no sound.
4. The phone sends `state` for each change, and `ended` at the end. `label` is the translated phase. `error`
   is translated text. `caption` is the words of that moment, at most 400 characters from the end: the words
   of the user, or in the phase `speaking` the part of the reply that plays.
5. `end`, a closed link or a lost phone ends the call. The phone ends the call when no frame comes from the
   watch for 10 seconds; the watch sends `played` each second also when nothing plays.

A call from the watch replaces a voice call that runs on the phone, and a call from the phone replaces a
call of the watch.

The microphone and the speaker of the watch are close together and watchOS gives no echo cancellation, so
the watch sends no microphone audio while the reply plays. The user taps to interrupt the reply. The voice
profile of the phone microphone ("Only my voice") does not apply to the microphone of the watch.

## Screen

The agent is at the bottom, and a tap on it sends the words or interrupts the reply. The words are above it. The
watch keeps the parts of the reply that were spoken before, dimmed, until the reply ends. It stores no words.

An aurora runs around the edge of the screen (`VoiceAurora.swift` and `VoiceAurora.kt`, the same algorithm). Each
syllable lights one patch with a random place, width, color and life. The level is the microphone while the
user speaks and the reply that plays while the agent speaks: `2 * sqrt(rms)`, so both voices look equally
strong. The colors come from the color of the agent, as in the voice bar of the phone
(`voice-palette.ts`). watchOS has no shaders and `GraphicsContext` has no conic gradient before watchOS 11, so
the light is three blurred shapes with an angular gradient. Both watches draw it at a third of the size, 30
times each second. With Reduce Motion (Wear OS: animations off) the light stands still.

## Frames

A frame is one tag byte and its body. Numbers are little-endian. Each frame has its length before it as a
32-bit number, at most 65536 bytes.

- On Wear OS, the frames go through one channel of the Wearable Data Layer (`/openbot/watch/voice`).
- The phone keeps up to 8 seconds of the reply on the way to the watch, so a slow link does not stop the voice.
  The watch starts to play when it has half a second of sound. For a watch call, the phone makes the first part of
  the reply longer and keeps more sound in reserve (`speech-pace.ts`), because the link adds a delay.
- On Apple, each `sendMessageData` carries all frames that wait, up to 48 KB (`VoiceOutbox`). It gathers frames for
  30 ms first, because a new part of the reply comes as many frames at the same time. At most 2 messages
  are on the way: the next one goes when the other side answers, or after 3 seconds. WatchConnectivity limits
  the number of messages, not their size. On the simulator it passed about 4 messages each second, and one
  message for each 100 ms of audio made the delay grow during the whole turn. A control frame goes before the
  audio that waits and can use a third message. An interrupt also stops the sound on the watch at once, before
  the phone answers.

| Tag | Name | From | Body |
| --- | --- | --- | --- |
| 0 | control | both | UTF-8 JSON of a `WatchVoiceRequest` or a `WatchVoiceUpdate` |
| 1 | microphone | watch | ADPCM block, 16 kHz, 100 ms |
| 2 | reply | phone | u32 generation, u32 position of the first sample, ADPCM block, 24 kHz |
| 3 | flush | phone | u32 generation. The watch drops all audio of older generations |
| 4 | pause | phone | empty |
| 5 | resume | phone | empty |
| 6 | played | watch | u32 generation, u32 number of samples played in that generation |
| 7 | listen | phone | u8: 1 opens the microphone stream, 0 closes it |
| 8 | speed | phone | u16: speed of the reply in percent |

The reply position starts at 0 in each generation. The phone sends the reply at most 3 seconds ahead of
`played`, so a stop is fast and the watch keeps a small buffer. The end of a reply part is the moment when
`played` passes its last sample. When `played` does not move for 5 seconds during a reply that is not
paused, the phone counts the part as done.

## ADPCM block

IMA ADPCM with 4 bits for each sample, mono: about 8 KB each second for the microphone and 12 KB for the
reply. Each block decodes alone, so a lost frame does not break the next one.

- Bytes 0 and 1: the first sample as i16. Byte 2: the step index (0 to 88). Byte 3: 0.
- Bytes 4 and 5: u16 number of samples in the block, the first sample included.
- Then the codes of the samples after the first one, two in each byte, the low 4 bits first.
- The encoder starts each block with its first sample as the predictor, and keeps the step index of the
  block before.

`scripts/watch-voice-codec-e2e.ts` (`bun run test:watch-voice-codec`) checks that the Swift and the Kotlin
code give the same bytes and the same samples.

## Android details

- A request from the watch can start the phone app with no activity. `HeadlessReact` then starts React
  Native without a window, as for Android Auto, and a headless task keeps the JavaScript timers. Without a
  window there are no window metrics, so the patch of `expo-router` takes them from
  `openBotWindowlessMetrics`. Without it, the root of the app stays empty and no call starts.
- While the call runs, the watch keeps a `/openbot/watch/voice/hold` request open on the phone: it sends a new
  one every 15 seconds, and the phone answers each after 20 seconds. The
  listener service stays bound, so Android does not stop the phone app.
- GPT live needs the microphone permission of the phone app, because WebRTC opens a real `AudioRecord` before
  `WatchLivePeer` replaces it. The phone microphone gives no sound to the call.
- The system speech recognizer reads the audio of the watch through `RecognizerIntent.EXTRA_AUDIO_SOURCE`
  (Android 13 and later). On older versions the user needs another speech recognizer in Settings > Voice.
- `org.jitsi:webrtc` has no interface for another microphone. `WatchLivePeer` replaces the `AudioRecord` and
  the `AudioTrack` inside its audio module. When this fails, the call uses the phone voice.

## Gemini live

The phone app runs Gemini live itself, for a call on the phone and for a call of the watch
(`src/features/chat/components/use-gemini-live-conversation.ts`). The protocol is in
`packages/team-client/src/gemini-live-session.ts`, which the desktop and the web client use too. The host makes
a token with its Gemini API key, and the phone connects to Google with that token. When the server has no key,
the call uses the phone voice. During the reply the microphone is closed, or it only listens for an
interruption when the phone cancels the echo.

## Native interface for JavaScript

- `OpenBotSpeech.setRemoteAudio(active)`: the microphone and the reply go to the watch while it is on.
  `conversationDuplex` is then `false`, `setCallAudio` and `playCue` do nothing, and a capture needs no
  microphone permission of the phone.
- `OpenBotWatch.voiceReady()`: Android only. JavaScript calls it when the headless task `OpenBotWatchVoice` is
  registered.
- `OpenBotWatch.voiceSupported`: the phone can run a call for the watch.
- `OpenBotWatch.sendVoice(message)` sends a control frame, and `closeVoice()` ends the link of the call after
  the frames that wait. `onWatchVoice` gives a control frame of the watch, and `onWatchVoiceClosed` says that
  the link ended or that the watch is silent for 10 seconds.
- GPT live: `liveOffer()` makes a WebRTC peer with the audio of the watch and the data channel `oai-events`,
  and gives the SDP offer after ICE gathering. `liveAnswer(sdp)` sets the answer. `onWatchLiveMessage` gives the
  text of the data channel and `onWatchLiveState` the connection state. `liveMicrophone`, `liveAudible`
  and `liveLevels` (0 to 1) are for mute, interrupt and the level meter. `liveClose()` ends the peer.
