import {
  AGENT_PROVIDERS,
  agentProviderName,
  PICKER_PROVIDERS,
  PROMPT_SUGGESTION_PROVIDERS,
} from "@openbot/contracts/agent-providers";
import {
  AGENT_PERMISSION_LEVELS,
  type AgentPermissionLevel,
  SETTING_LINK_IDS,
  type SettingLinkId,
} from "@openbot/contracts/ipc";
import { TRANSLATED_LOCALES, type TranslatedLocale } from "@openbot/i18n/locale";
import { type PhoneSettingNameKey, type SettingNameKey, settingName } from "@openbot/i18n/setting-names";

interface SettingLinkEntry {
  title: string;
  place: string;
  about: string;
  words: string;
  phonePlace?: string;
  details?: string;
}

const APP = "OpenBot Settings";
const WEB_PREFS = "Web client (openbot.run/app): Settings > Preferences";
const AGENT = "agent settings (side panel of the agent's chat)";
const PHONE_VOICE_PATH =
  "On the phone, Voice is in the personal settings, not in Server settings: open the server menu (Open servers) and tap the user's name at the bottom to open Settings.";

const SETTING_LINKS: Record<SettingLinkId, SettingLinkEntry & { steps?: string }> = {
  "general.send-shortcut": {
    title: "Send shortcut",
    place: `Desktop app: ${APP} > General. ${WEB_PREFS}.`,
    about: "Which keys send a message: Enter, or Cmd/Ctrl+Enter.",
    words: "enter key newline keyboard composer submit",
  },
  "general.sort-chats": {
    title: "Sort chats",
    place: `Desktop app: ${APP} > General. ${WEB_PREFS}.`,
    about: "The order of the chats in the sidebar.",
    words: "sidebar order recent manual list",
  },
  "general.agent-steps": {
    title: "Show agent steps",
    place: `Desktop app: ${APP} > General. ${WEB_PREFS}. On the phone app: Settings > Conversations > Reply details (Show agent thinking, Show subagents, Show saved memories, Show notes from ACP agents, Full visuals, Collapse routines).`,
    about:
      "Show or hide the steps and tool calls of an agent in the chat. On the phone app, switches under Reply details hide thinking, subagents, saved memories, ACP notes, full visuals, or collapse routine runs. The progress messages that an agent writes stay in the chat.",
    words: "tool calls thinking progress activity details verbose hide reply",
  },
  "general.acp-notes": {
    title: "Show notes from ACP agents",
    place: `Desktop app: ${APP} > General. ${WEB_PREFS}. On the phone app: Settings > Conversations > Reply details.`,
    about:
      "Show intermediate notes from Gemini, Grok and other ACP agents as chat messages on this device (may include reasoning).",
    words: "acp gemini grok intermediate notes reasoning thoughts messages",
  },
  "general.compact-message-actions": {
    title: "Compact message actions",
    place: `Desktop app: ${APP} > General. ${WEB_PREFS}.`,
    about:
      "Show React, Reply and More beside a message and the time between messages, instead of showing all actions and the time under each message.",
    words: "buttons hover copy retry toolbar actions timestamps compact",
  },
  "general.external-links": {
    title: "Open external links in",
    place: `Desktop app only: ${APP} > General.`,
    about:
      "Open links from chats, sign-in pages and billing pages in the OpenBot browser, the default browser of the computer, or another installed browser or command.",
    words: "links browser chrome safari default open url utm",
  },
  "general.analytics": {
    title: "Link analytics to my account",
    place:
      "Desktop app: Settings > General > Permissions. Web client: Settings > Preferences. Phone app: Settings > Privacy and security.",
    about:
      "Links analytics to your account ID and email on this device. When you turn it off, OpenBot still sends basic usage data with a random install ID. On the desktop app, Alt-clicking this row reveals Turn off all telemetry.",
    words: "privacy data sharing telemetry tracking",
  },
  "appearance.theme": {
    title: "Theme",
    place: `Desktop app: ${APP} > Appearance. ${WEB_PREFS}. On the phone app: Settings > Appearance.`,
    about: "Light, dark or system colors. The desktop app also loads custom theme palettes.",
    words: "dark mode light mode night colors palette",
  },
  "appearance.language": {
    title: "Language",
    place: `Desktop app: ${APP} > Appearance. ${WEB_PREFS}. On the phone app: Settings > Language.`,
    about: "The language of the OpenBot menus, buttons and messages.",
    words: "translation locale interface english polish german spanish french",
  },
  "appearance.interface-size": {
    title: "Interface size",
    place: `Desktop app: ${APP} > Appearance. On the phone app: Settings > Appearance > Text size.`,
    about:
      "The size of text and controls. On computer and web, Appearance also has Text weight, Letter spacing, Chat text size, Chat line spacing and Chat width.",
    words: "zoom scale bigger smaller font size text size width spacing",
  },
  "appearance.interface-font": {
    title: "Interface font",
    place: `${APP} > Appearance on a computer. It is not on the phone or in a browser.`,
    about: "The font of menus, chats and settings.",
    words: "typeface font family",
  },
  "appearance.code-font": {
    title: "Code font",
    place: `${APP} > Appearance on a computer. It is not on the phone or in a browser.`,
    about: "The font of code, terminals and file paths.",
    words: "monospace typeface terminal",
  },
  "appearance.chat-color": {
    title: "Chat color",
    place: `Desktop app: ${APP} > Appearance. ${WEB_PREFS}. On the phone app: Settings > Appearance > Message color.`,
    about:
      "The color of the user's own message bubbles. People on the user's servers see it too. With None, the user's bubbles in a chat with an agent can take the agent's color.",
    words: "bubble color accent tint",
  },
  "appearance.bubble-style": {
    title: "Your bubbles",
    place: `Desktop app: ${APP} > Appearance. ${WEB_PREFS}.`,
    about:
      "The style of the user's bubbles in a chat with an agent. Solid and Tint use the user's Chat color, or the color of the agent's avatar when Chat color is None. Classic is the plain bubble with a light tint of the Chat color.",
    words: "bubble color agent color style",
  },
  "appearance.chat-background": {
    title: "Chat background",
    place: `Desktop app: ${APP} > Appearance. ${WEB_PREFS}. On the phone app: Settings > Appearance > Chat background.`,
    about:
      "The background color of chats, chosen separately for Light and Dark themes (auto-adjusted for contrast). For a picture, GIF, video or scene behind the window, use Backdrop.",
    words: "wallpaper color background tint theme",
  },
  "appearance.chat-backdrop": {
    title: "Backdrop",
    place: `Desktop app: ${APP} > Appearance > Backdrop. ${WEB_PREFS} > Backdrop. On the phone app: Settings > Appearance > Chat background.`,
    about:
      "A scene, picture, GIF, video or agent page behind the whole window, only on the device where it is set. None removes it. The Undo button of an agent's new backdrop shows only for a few seconds; after that, the user selects None or another backdrop here.",
    words: "scene scenes behind window animated video gif wallpaper image",
  },
  "appearance.logo-color": {
    title: "Logo color",
    place: `Desktop app: ${APP} > Appearance. On the phone app: Settings > Appearance > App icon.`,
    about:
      "The color of the OpenBot icon in the Dock, the taskbar and the Dynamic Island (or the home screen icon on the phone).",
    words: "app icon dock icon",
  },
  "proactivity.enabled": {
    title: "Proactivity",
    place: `Desktop app: ${APP} > Proactivity. Web client: Settings > Proactivity. On the phone, open Settings > Proactivity. It is in the personal settings, not in Server Settings. When the entry is absent, the server needs an update.`,
    about:
      "Choose topics (Deadlines, Replies, Next steps, Ideas), included servers, primary agent, daily or shared budget and reserve limits, alert hours and attention level, and allow email, a calendar or GitHub in Sources (or delete Proactivity data). Drafts stay private.",
    steps:
      "To add a calendar: 1. In Marketplace > Apps, connect Google Calendar or Outlook Calendar and sign in. Proactivity cannot use Apple Calendar or other calendars. 2. Open Proactivity > Sources. On a computer, select Edit next to the server; on the phone, select the server. 3. Under Check calendar meetings, select Add a calendar, then Save. Email and GitHub show on the same page after they are connected. Only the owner or an admin of the server can add these sources.",
    words:
      "proactive initiative follow-up followups reminders check-ins reach out suggestions automatic nudges budget calendar",
  },
  "notifications.rules": {
    title: "Notification rules",
    place: `Desktop app: ${APP} > Notifications > Notify me about. ${WEB_PREFS} > Notifications. On the phone app: Settings > Notifications.`,
    about:
      "Synced across all devices. Under Notify me about choose all activity, only when an agent needs me, nothing, or Choose kinds (questions, approvals, sign-in requests, browser handoffs, task replies, failures, routines, channel messages, thread replies). Pause everything for 1 hour or until tomorrow, turn on Only my agents, and add per-server/agent/channel Exceptions. Under Phone and watch choose when to send there: always, after some time away from the computer, or never.",
    words:
      "what you hear exceptions between devices away phone watch mute pause nothing only my agents approvals channel thread rules",
  },
  "notifications.desktop": {
    title: "Desktop notifications",
    place: `Desktop app only: ${APP} > Notifications.`,
    about:
      "System notifications when an agent needs attention or finishes. When they are off on this computer, Notifications shows Desktop notifications with Turn on. Also has Test notification and Open system settings.",
    words: "alerts notify popup banner test",
  },
  "notifications.preview": {
    title: "Show message preview",
    place: `Desktop app: ${APP} > Notifications. On the phone app: Settings > Notifications.`,
    about: "Show the start of the agent's reply in notifications.",
    words: "privacy notification text content",
  },
  "notifications.task-sound": {
    title: "Play a sound when a task finishes",
    place: `Desktop app: ${APP} > Notifications. ${WEB_PREFS} > This browser.`,
    about:
      "Choose a sound theme (Off, Classic, Warm, Mechanical, Bubbly, Clicky) played when an agent finishes a task.",
    words: "sound chime ding done audio theme",
  },
  "notifications.action-sounds": {
    title: "Action sounds",
    place: `Desktop app: ${APP} > Notifications. ${WEB_PREFS} > This browser.`,
    about:
      "Choose a sound theme (Off, Warm, Mechanical, Bubbly, Clicky) for short sounds that confirm actions, such as sending a message.",
    words: "sound effects click audio feedback theme",
  },
  "keyboard.ask-screen": {
    title: "Ask about the screen",
    place: `Desktop app only: ${APP} > Keyboard.`,
    about:
      "The shortcut that works in any app and selects a part of the screen to ask an agent about it (Option+Space on Mac, Alt+Q on Windows and Linux). A switch turns the shortcut off. To change it, the user clicks the keys and presses new ones. Only in the OpenBot desktop app (unavailable on some Linux Wayland/tiling setups).",
    words:
      "keyboard shortcut shortcuts hotkey hotkeys keybinding option space selection overlay raycast spotlight screen ask",
  },
  "keyboard.shortcuts": {
    title: "Keyboard shortcuts",
    place: `Desktop app: ${APP} > Keyboard. Web client: Settings > Keyboard.`,
    about:
      "Customize 14 in-app keyboard shortcuts (New/Previous/Next thread, Previous/Next/New agent, Search everything, Search in chat, Focus the message box, Start or stop dictation, Go back/forward, Show or hide sidebar, Show keyboard shortcuts) and view fixed shortcuts or Reset all.",
    words: "hotkeys keybindings bindings remap customize reset new thread search dictation sidebar",
  },
  "voice.models": {
    title: "Speech recognition and reply models",
    place: `Desktop app: ${APP} > Voice (Speech recognition and Reply voice cards at the top).`,
    about:
      "Choose, download or remove local speech-to-text models (TinyASR, Parakeet, Whisper turbo, Cohere, Qwen3-ASR, SenseVoice, Zipformer) or cloud STT (ElevenLabs, Groq), and local Reply voice (Supertonic 3) or cloud TTS (ElevenLabs, xAI) with API keys.",
    words: "stt tts download local model whisper parakeet tinyasr supertonic elevenlabs groq xai qwen cohere",
    phonePlace: `On the phone app: Settings > Voice > Speech recognition or Reply voice. ${PHONE_VOICE_PATH}`,
  },
  "voice.dictation": {
    title: "Voice dictation",
    place: `On a computer: ${APP} > Voice.`,
    about: "Speak a message instead of typing it, using a local or cloud (ElevenLabs, Groq) speech recognition model.",
    words: "speech to text voice input microphone talk transcribe transcription whisper cloud elevenlabs groq api key",
    phonePlace: `On the phone app: Settings > Voice > Speech recognition. ${PHONE_VOICE_PATH}`,
  },
  "voice.meet-model": {
    title: "Google Meet transcription",
    place: `Desktop app (local server): ${APP} > Voice > Google Meet. For a remote server: Server settings > Agent defaults > Google Meet (or phone: Server settings > Agents > Google Meet).`,
    about:
      "Choose and download the default local or cloud speech-to-text model used when an agent joins a Google Meet call.",
    words: "meet meeting transcription stt call caption captions speech model",
  },
  "voice.dictation-language": {
    title: "Dictation language",
    place: `On a computer: ${APP} > Voice. The phone has its own setting: on the phone, open Settings > Voice > Dictation language, in the personal settings, not in Server Settings. When that row is missing, first select Phone recognizer in Settings > Voice > Speech recognition.`,
    about: "The language that dictation listens for.",
    words: "speech language recognition",
  },
  "voice.preferred-languages": {
    title: "Preferred languages",
    place: `Desktop app: ${APP} > Voice > Preferred languages. ${WEB_PREFS} > Live voice > Preferred languages. On the phone app: Settings > Voice > Preferred languages.`,
    about:
      "The languages that the user speaks. Both GPT live voice and Gemini live voice expect these languages, so a short greeting is less often heard as a wrong one. It is not a full language lock, and on desktop it also guides suggested speech recognition models. Automatic means that no language is chosen.",
    words: "live voice conversation call wrong language english only speak greeting recognition",
    phonePlace: PHONE_VOICE_PATH,
  },
  "voice.smart-turn": {
    title: "Smart Turn",
    place: `Desktop app only: ${APP} > Voice > Voice conversation.`,
    about:
      "Local end-of-turn speech detection for voice conversations: waits for the user to finish a sentence and can send words before Pause before sending runs out.",
    words: "smart turn end of sentence endpointing detection finish talking conversation",
  },
  "voice.read-replies": {
    title: "Read replies aloud",
    place: `On a computer: ${APP} > Voice. The phone app has no switch that reads replies aloud automatically: there, the user touches and holds one reply, then taps Read aloud.`,
    about:
      "When the user dictates a message, OpenBot reads the agent's reply aloud using the chosen Reply voice model (Supertonic 3, ElevenLabs or xAI).",
    words: "text to speech tts speak voice output read aloud audio say cloud elevenlabs xai api key",
  },
  "voice.speech-voice": {
    title: "Voice",
    place: `On a computer: ${APP} > Voice. On the phone app: Settings > Voice > Reply voice, tap the model in use (such as Supertonic 3 or an ElevenLabs model), then Set up > Voice. The Voice row on the phone's Settings > Voice screen, shown only while GPT live voice is on, chooses the live conversation voice, not this one.`,
    about: "The voice that reads replies aloud.",
    words: "tts voice speaker",
    phonePlace: PHONE_VOICE_PATH,
  },
  "voice.speech-speed": {
    title: "Speech speed",
    place: `Desktop app: ${APP} > Voice > Speed.`,
    about: "How fast replies are read aloud.",
    words: "tts rate faster slower speed",
    phonePlace: `On the phone app: Settings > Voice > Conversation > Reply speed. ${PHONE_VOICE_PATH}`,
  },
  "voice.turn-pause": {
    title: "Pause before sending",
    place: `On a computer: ${APP} > Voice.`,
    about: "How long OpenBot waits after the user stops talking in a voice conversation.",
    details:
      "OpenBot sends the words after this silence: 0.1 to 10 seconds, 1.5 by default (Smart Turn above it can send sooner when a sentence finishes). Choose a longer pause when OpenBot sends too early or splits a sentence. The new value applies from the next voice conversation. The computer and the phone each have their own value. GPT live voice and Gemini live voice do not use it. On a computer, it is only for Open microphone. Push to talk in the voice bar is the other way there: OpenBot listens while the user holds the button or the keys, so a stop does not send the words. The phone app has no Push to talk.",
    words:
      "voice conversation talk speak speech microphone silence silent quiet wait delay timeout duration detection cut cuts off interrupt early soon finish split sentence mid turn",
    phonePlace: `On the phone app: Settings > Voice > Conversation > Pause before sending. ${PHONE_VOICE_PATH}`,
  },
  "voice.talk-key": {
    title: "Push to talk key",
    place: `Desktop app: ${APP} > Voice. ${WEB_PREFS} > Voice conversation > Push to talk key.`,
    about:
      "The keys that the user holds to talk in a voice conversation with Push to talk. The user clicks the key button and presses the new keys.",
    words: "hold keyboard shortcut hotkey hotkeys keybinding ptt",
  },
  "voice.codex-live": {
    title: "GPT live voice",
    place: `Desktop app: ${APP} > Voice. ${WEB_PREFS} > Live voice.`,
    about:
      "Voice conversations with any agent use OpenAI live voice with a ChatGPT sign-in (with choices for Voice, Model, and ChatGPT Account when multiple accounts exist). The voice, the requests and the replies go to OpenAI.",
    words: "realtime live conversation talk openai chatgpt codex gpt cloud speech to speech",
    phonePlace: `On the phone app: Settings > Voice > GPT live voice. ${PHONE_VOICE_PATH}`,
  },
  "voice.gemini-live": {
    title: "Gemini live voice",
    place: `Desktop app: ${APP} > Voice > Live voice. ${WEB_PREFS} > Live voice > Gemini live voice.`,
    about:
      "Voice conversations with any agent use Gemini 4 Live with a Gemini API key. The voice, the requests and the replies go to Google. For agents on this computer, the user adds the key below the switch when the switch is on. For agents on a joined server, the key of that server is used: an owner or an admin adds it in Server settings > Agent defaults.",
    words: "realtime live conversation talk gemini api key cloud speech to speech",
    phonePlace: `On the phone app: Settings > Voice > Gemini live voice (with per-server switches). ${PHONE_VOICE_PATH}`,
  },
  "voice.server": {
    title: "Voice server",
    place: `On a computer: ${APP} > Voice.`,
    about:
      "Use your own OpenAI-compatible voice server for dictation, spoken replies or both, with its address and an optional API key.",
    words: "openai compatible self hosted local whisper endpoint url address api key cloud transcription tts stt",
    phonePlace: `On the phone app: Settings > Voice > Speech recognition or Reply voice > Your voice server > Set up. ${PHONE_VOICE_PATH}`,
  },
  "profile.account": {
    title: "Profile and account",
    place: `Desktop app: ${APP} > Profile. Web client: Settings > Profile. On the phone app: Settings > tap your name at the top.`,
    about:
      "Edit display name and profile photo, see account email, share the yearly activity card, unsnooze browser extension sign-in requests, or Sign out.",
    words: "profile name photo avatar email sign out logout logout account activity share extension snooze",
  },
  "profile.sessions": {
    title: "Account sessions",
    place: `Desktop app: ${APP} > Profile > Account sessions. Web client: Settings > Profile > Account sessions. On the phone app: Settings > Privacy and security > Account sessions.`,
    about:
      "Lists signed-in desktop, phone and hosted server sessions and lets the user disconnect or revoke other devices.",
    words: "sessions devices logged signed in revoke disconnect security logout",
  },
  "profile.delete-account": {
    title: "Delete account",
    place: `Desktop app: ${APP} > Profile > Delete account. Web client: Settings > Profile > Delete account.`,
    about:
      "Schedules OpenBot account deletion after a waiting period (can be canceled while pending; blocked while active paid plans or shared owned servers remain).",
    words: "delete remove close cancel account permanently",
  },
  "billing.plans": {
    title: "Billing and server plans",
    place: `Desktop app: ${APP} > Billing. Web client: Settings > Billing. On the phone app: Settings > Billing.`,
    about:
      "Manage hosted server subscriptions (upgrade, downgrade, add storage, move machine, cancel or renew, wake or delete stopped servers), add a hosted server, and open the Stripe portal for payment method and invoices.",
    words:
      "billing subscription plan plans payment card invoice invoices stripe hosted server upgrade downgrade cancel",
  },
  "billing.license": {
    title: "License",
    place: `Desktop app: ${APP} > Billing > License. Web client: Settings > Billing > License.`,
    about:
      "View Personal vs commercial Starter or Team license status, buy a commercial license, assign or remove seats by email, rename the organization, change seat count or billing period, or cancel/renew.",
    words: "license commercial team starter seats organization company business buy",
  },
  "billing.credits": {
    title: "Buy and move credits",
    place: `Desktop app: ${APP} > Billing > Credits. Web client: Settings > Billing > Credits. On the phone app: Settings > Credits (view balances, move credits and history; buy credits on a computer).`,
    about:
      "View personal and per-server OpenBot credit balances and expiry dates, buy credit packs, move credits between personal account and owned servers, and view credit usage history.",
    words: "credits balance buy pack move transfer history expiring top up billing",
  },
  "referral.invite": {
    title: "Invite friends",
    place: `Desktop app: ${APP} > Invite friends. Web client: Settings > Invite friends. On the phone app: Settings > Invite friends.`,
    about:
      "Copy your personal referral link so friends get a discount on their first payment and you earn referral credit; track available, pending and total earned credit and invited friends.",
    words: "referral refer invite friends link discount earn credit promo",
  },
  "phones.devices": {
    title: "Your phones",
    place: `Desktop app only: ${APP} > Mobile Connect.`,
    about:
      "Connect the OpenBot phone app (iPhone, Android) to this computer by QR code, and see or revoke connected phones.",
    words: "mobile iphone android ios app pair qr code phone",
  },
  "phones.permanent-link": {
    title: "Permanent link",
    place: `Desktop app only: ${APP} > Mobile Connect > Permanent link.`,
    about:
      "Create, show QR, replace or revoke a reusable Mobile Connect sign-in link for devices signed in repeatedly, and see how many phones use it.",
    words: "mobile connect reusable permanent qr link pairing phone",
  },
  "phones.network-route": {
    title: "How devices connect",
    place: `Desktop app only (local server): ${APP} > Mobile Connect > How devices connect.`,
    about:
      "Switch how remote devices connect to this computer: Through OpenBot (works on any network, end-to-end encrypted) or Private network (Tailscale or local Wi-Fi only; chats and files never pass through OpenBot relays).",
    words: "tailscale lan wifi local network private route relay mobile connect direct",
  },
  "app.launch-at-login": {
    title: "Launch OpenBot at login",
    place: `Desktop app only (packaged builds): ${APP} > App behavior.`,
    about: "Open OpenBot automatically when the user signs in to the computer (macOS, Windows and Linux).",
    words: "startup autostart boot login items",
  },
  "app.restore-workspace": {
    title: "Restore the last workspace on launch",
    place: `Desktop app only: ${APP} > App behavior.`,
    about: "Open the workspace and tasks of the previous session at start.",
    words: "reopen session tabs",
  },
  "app.fast-server-connection": {
    title: "Fast connection to servers",
    place: `Desktop app only: ${APP} > App behavior.`,
    about: "Keep the connections to joined servers open in the background.",
    words: "remote server connection background",
  },
  "app.quit-guard": {
    title: "Hold ⌘Q to quit",
    place: `Desktop app on macOS only: ${APP} > App behavior.`,
    about:
      "Choose when macOS requires holding or pressing ⌘Q twice before quitting OpenBot: While agents work, Always, or Never.",
    words: "quit cmd q accidental exit confirm macos guard",
  },
  "app.menu-bar": {
    title: "Show OpenBot in the menu bar",
    place: `Desktop app on macOS only: ${APP} > App behavior.`,
    about:
      "Show OpenBot in the macOS menu bar to open OpenBot or ask about the screen, and keep OpenBot running in the background when the window closes.",
    words: "menubar tray status bar macos background keep running",
  },
  "app.show-in-dock": {
    title: "Show OpenBot in the Dock",
    place: `Desktop app on macOS only: ${APP} > App behavior (requires menu bar icon to be on).`,
    about: "When off, hides the OpenBot icon from the macOS Dock whenever no OpenBot window is open.",
    words: "dock icon hide macos",
  },
  "app.keep-running": {
    title: "Keep OpenBot running in the background",
    place: `Desktop app on Windows and Linux only: ${APP} > App behavior.`,
    about:
      "Keep OpenBot running in the system tray after closing the window so active agents and routines keep working.",
    words: "tray background close window minimize windows linux",
  },
  "app.keep-awake": {
    title: "Keep this computer awake",
    place: `${APP} > App behavior`,
    about:
      "Prevent sleep while agents work, so routines and long tasks continue. Only in the OpenBot desktop app on macOS and Windows: the desktop app on Linux does not have it, and there the card has no Open button.",
    words: "sleep caffeinate prevent sleep idle lid power",
  },
  "app.keep-awake-on-battery": {
    title: "Also on battery",
    place: `${APP} > App behavior`,
    about:
      "Keep the computer awake also when it is not plugged in. Only in the OpenBot desktop app on macOS and Windows: the desktop app on Linux does not have it.",
    words: "battery power sleep",
  },
  "app.use-gpu": {
    title: "Use the graphics card",
    place: `Desktop app on Windows only: ${APP} > App behavior.`,
    about:
      "Turn GPU hardware acceleration on or off on Windows (turning it off fixes black spots on Dynamic Island or Agent dock; restarts OpenBot when idle).",
    words: "gpu graphics hardware acceleration black spots glitch render windows",
  },
  "island.show": {
    title: "Dynamic Island",
    place: `Desktop app only (main window): ${APP} > Dynamic Island.`,
    about:
      "Show agent activity and items that need attention at the top of the screen on macOS (MacBook notch), Windows and Linux (X11/XWayland). The same tab also configures Show idle island, additional displays, haptics (macOS), position reset, size, and which servers appear.",
    words: "notch status top of screen overlay displays idle servers",
  },
  "dock.show": {
    title: "Show the agent dock",
    place: `Desktop app only (main window): ${APP} > Agent dock.`,
    about:
      "Show the agents in a quick-chat dock either floating above other apps at the screen edge or inside the OpenBot window.",
    words: "dock floating edge sidebar pin pinned quick chat overlay launcher",
  },
  "dock.placement": {
    title: "Agent dock position and behavior",
    place: `Desktop app only (main window): ${APP} > Agent dock.`,
    about:
      "Choose Position (Above other apps vs In the OpenBot window), Display, Screen edge (left/right), Dock size, Hide when not in use, Edge strip, Show finished work, and Show agents with new messages.",
    words: "dock position placement auto hide edge left right display monitor overlay window",
  },
  "dock.agents": {
    title: "Agents on the dock",
    place: `Desktop app only (main window): ${APP} > Agent dock.`,
    about: "Choose which agents of the active server the dock shows.",
    words: "dock agents list roster",
  },
  "read-aloud.shortcut": {
    title: "Read selected text aloud",
    place: `Desktop app only: ${APP} > Read aloud.`,
    about:
      "Enable or change the global shortcut (default Alt+Shift+R) to read highlighted text aloud from any app with a floating speaker popup (needs Accessibility permission on macOS).",
    words: "read aloud selection highlight text to speech tts global shortcut any app",
  },
  "read-aloud.voice": {
    title: "Reading voice",
    place: `Desktop app only: ${APP} > Read aloud (shown when Read selected text aloud is on).`,
    about:
      "Choose a separate TTS model (local Supertonic 3 or cloud ElevenLabs / xAI; cloud paths redact recognized passwords/API keys), voice, speed, and Keep the model loaded for Read aloud.",
    words: "read aloud selection tts model supertonic elevenlabs xai speed keep loaded",
  },
  "computer-use.permissions": {
    title: "System permissions",
    place: `${APP} > Computer Use`,
    about:
      "Shows if Computer Use is ready on this computer, and what is missing when it is not (Screen Recording and Accessibility controls on macOS; status banner on Windows and Linux). Show it when Computer Use is not ready.",
    words: "computer use ready not ready permissions screen recording accessibility grant macos privacy driver",
  },
  "computer-use.browser-profiles": {
    title: "Use signed-in browser profiles",
    place: `${APP} > Computer Use`,
    about:
      "Let agents with Computer Use connect to Chrome or another browser where the user is already signed in, for all agents. It is not the browser profile of an agent in the OpenBot browser: agent.browser-profile is. Show it for launch_grant_required. It is only in the main window, and it must be on in OpenBot on the computer that runs that browser. The card opens the settings of the computer that shows this chat: for another computer, tell the user to open the setting there. If it is not there, that OpenBot is older than 0.93.0: ask the user to update it.",
    words: "signed in existing own chrome edge brave profile consent grant launch_grant_required remote debugging",
  },
  "glide.shortcut": {
    title: "Glide",
    place: `Desktop app only (main window): ${APP} > Glide.`,
    about:
      "Live floating screen-aware voice and text assistant over any app. Configure its global shortcut (default Ctrl+Space), Push to talk key, macOS Screen Recording/Accessibility/Microphone permissions, default Input mode (Open microphone, Push to talk, Type a request, Muted), and Share the screen on start.",
    words:
      "glide live screen assistant overlay floating ctrl space hotkey voice screen share talk another other app apps without switching window looking",
  },
  "glide.model": {
    title: "Glide model and replies",
    place: `Desktop app only (main window): ${APP} > Glide.`,
    about:
      "Choose which AI model Glide uses on the active server (Automatic or specific model), Codex Speed (Standard, Fast or Ultrafast), Speak replies aloud, and reply Text size and Text color.",
    words: "glide model speed fast ultrafast mode speak replies text size color",
  },
  "wisper.enable": {
    title: "Wisper",
    place: `Desktop app only (main window): ${APP} > Wisper.`,
    about:
      "System-wide voice dictation into any app at the cursor with a floating pill. Enable Wisper, grant macOS Accessibility and Microphone permissions, configure Overlay style (Full/Minimal), When idle, Result display time, Press Enter after pasting, and Keep text in clipboard.",
    words: "wisper whisper system wide dictation paste clipboard enter overlay pill any app",
  },
  "wisper.talk-key": {
    title: "Wisper talk key and microphone",
    place: `Desktop app only (main window): ${APP} > Wisper.`,
    about:
      "Configure the Wisper global Talk key (including Fn on macOS), Activation mode (Hold to talk vs Press to toggle; Linux is toggle only), input Microphone, Keep microphone warm, and Recognition model and languages.",
    words: "wisper talk key fn hold toggle microphone mic warm recognition model",
  },
  "updates.auto-download": {
    title: "Automatically download updates",
    place: `Desktop app only: ${APP} > Updates (hidden when managed by Host Manager).`,
    about: "Download new OpenBot versions in the background as soon as they are available.",
    words: "download updates background automatic",
  },
  "updates.track": {
    title: "Early access",
    place: `Desktop app only: ${APP} > Updates (hidden when managed by Host Manager).`,
    about: "Get each OpenBot release while it rolls out, before most computers get it. It may be unstable.",
    words: "early access staged rollout beta preview channel version unstable",
  },
  "updates.auto-install": {
    title: "Install updates automatically",
    place: `Desktop app only: ${APP} > Updates (hidden when managed by Host Manager).`,
    about:
      "Install new OpenBot versions automatically when the user is away and agents are idle (waits if unsaved text exists and briefly disconnects server members).",
    words: "auto update upgrade install restart",
  },
  "updates.allow-remote": {
    title: "Allow updates from server members",
    place: `Desktop app only: ${APP} > Updates (hidden when managed by Host Manager).`,
    about:
      "Let signed-in server members request an idle update of this host computer (owners and admins can also force a restart).",
    words: "remote updates members allow host upgrade",
  },
  "credits.explainer": {
    title: "What are credits?",
    place: "OpenBot > Credits (the credits button in the narrow bar on the left, or Help > What are credits?)",
    about:
      "A short explainer of OpenBot credits: they pay for pictures and videos that agents make, not for voices, chats do not use them, each media model has its own price, and packs of credits can be bought. Google app calls of agents also use the server's credits after the free calls of each month; the explainer does not show this, the Google apps server place does.",
    words: "credits credit tokens token price prices cost costs pay balance buy pack packs media picture video free",
  },
  "agent.profile": {
    title: "Agent profile",
    place: `${AGENT} (top of the side panel). On the phone app: tap the agent's name > Edit.`,
    about:
      "Edit this agent's Name, Title, Description and Avatar (photo upload, Plush/Flat/Glow style (the phone app has only Plush and Flat), shape, eyes, avatar color). Also in agent settings: Files, Tables, Usage, Apps (desktop/web), Publish template, Provider settings and Working directory.",
    words: "name title description avatar rename photo icon picture profile edit",
  },
  "agent.model": {
    title: "Agent model",
    place: AGENT,
    about: "The provider, provider account, model, reasoning effort and fast/ultrafast speed mode of this agent.",
    words: "provider claude codex gpt gemini llm reasoning effort fast ultrafast mode switch model account",
  },
  "agent.backup-models": {
    title: "Backup models",
    place: AGENT,
    about:
      "Models that the agent uses when its own model hits a usage limit or fails, with Ask before switching, Switch at % left, and Copy to agents on the same model.",
    words: "fallback limit failover switch percent backup",
  },
  "agent.chat-color": {
    title: "Chat color",
    place: `${AGENT} on a computer (desktop and web client). The phone app has avatar color only, not per-agent chat color.`,
    about: "The color of this agent's chat.",
    words: "agent color bubble",
  },
  "agent.voice": {
    title: "Agent voice",
    place: `${AGENT} > Brain > Voice (Voice conversation and Spoken replies). On the phone app: agent settings > Brain > Voice conversation (live voice only).`,
    about: "Choose a per-agent Voice conversation (live) voice and Spoken replies (read aloud) voice.",
    words: "live spoken tts reply speaker per agent",
  },
  "agent.instructions": {
    title: "Instructions",
    place: `${AGENT} > Knows. On a joined server, only the owner or an admin can edit this.`,
    about: "The standing instructions of this agent (AGENTS.md or CLAUDE.md): persona, rules and reply style.",
    words: "system prompt rules persona agents.md claude.md behavior",
  },
  "agent.memories": {
    title: "Memories",
    place: `${AGENT} > Knows.`,
    about: "The facts that this agent remembers, to read, edit, archive or delete.",
    words: "memory remember forget saved facts archive",
  },
  "agent.skills": {
    title: "Skills",
    place: `${AGENT} > Knows.`,
    about: "The skills that this agent can use.",
    words: "skill plugins abilities",
  },
  "agent.routines": {
    title: "Routines",
    place: `${AGENT} > Does.`,
    about: "The scheduled and webhook routines of this agent.",
    words: "schedule cron recurring every day reminder automation webhook",
  },
  "agent.check-in": {
    title: "Check in on its own",
    place: `${AGENT} > Does, above Routines. The phone app has no switch: it shows the check-in as a routine in Routines.`,
    about:
      "On: one routine of this agent runs at 09:00, 13:00, 17:00 and 21:00. It reads memories, past chats and reachable apps, and writes to the user only when something needs the user. It does nothing outside OpenBot. Off removes the routine.",
    words: "checkin checkins proactive initiative unprompted nudge followup",
  },
  "agent.notification-level": {
    title: "Notify me",
    place: `${AGENT} (below Rules on computer; under Rules > Notify me about on the phone app).`,
    about: "Which messages of this agent send the user a notification.",
    words: "notifications mute quiet alerts",
  },
  "agent.access": {
    title: "Access",
    place: `${AGENT} > Permissions. On a joined server, only the owner or an admin can change this.`,
    about:
      "What the agent can do without approval: Workspace only, Ask first or Full access. The choices depend on the provider: read_agent gives them in permissionLevels.",
    words: "permissions approvals sandbox full access ask workspace security",
  },
  "agent.computer-use": {
    title: "Computer Use",
    place: `${AGENT} > Permissions. On a joined server, only the owner or an admin can change this.`,
    about:
      "Let this agent see the screen and control apps on this computer. It does not show if Computer Use is ready: computer-use.permissions does.",
    words: "control apps click screen mouse keyboard desktop automation",
  },
  "agent.local-scripts": {
    title: "Local scripts",
    place: `${AGENT} > Permissions. On a joined server, only the owner or an admin sees this row, and an older server shows it only after an update. A member asks the owner or an admin.`,
    about:
      "Off blocks local scripts. View only lets scripts on the host read this agent's name, avatar, and status without sending messages or accepting approvals. Full also lets scripts send messages, run routines, answer questions, accept or decline approvals, change provider, model and account, and start a new chat. It works on Mac, Windows and Linux. read_agent does not show its value.",
    words: "applescript automation scripts osascript view only status avatar",
  },
  "agent.folders": {
    title: "Folders",
    place: `${AGENT} > Rules > Folders. On a joined server, only the owner or an admin can change this.`,
    about:
      "Extra folders that this agent can read and change (when Access is Workspace only) and Excluded folders that stay read-only, alongside Workspace and the Shared folder.",
    words: "directories files access project folder workspace excluded",
  },
  "agent.busy-message": {
    title: "While working",
    place: `${AGENT} > Advanced. On a joined server, only the owner or an admin can change this.`,
    about:
      "What happens to a message from the user or another agent that arrives while the agent works: use host default, queue it, or steer the work.",
    words: "queue steer interrupt busy",
  },
  "agent.browser-profile": {
    title: "Browser profile",
    place: `${AGENT} > Browser. On the phone app: Agent info > Advanced > Browser profile. On a joined server, only the owner or an admin can change this.`,
    about:
      "Which browser profile (Shared, Only this agent, or a named profile with its own sign-ins and proxy) this agent uses.",
    words: "browser cookies sign in logins profile chrome",
  },
  "agent.browser-computer": {
    title: "Browse through my computer",
    place: `${AGENT} > Browser, and Server settings > Browser profiles. Joined server only. The user turns it on in the OpenBot desktop app on the computer to use; the web and phone apps show it and can turn it off. Only the owner or an admin can change this.`,
    about:
      "When on, all agents on the server browse through the internet connection of the computer of the person who turned it on, while OpenBot is open there, and from the server when it is offline. It can help when a site refuses the connection of the server. A browser profile with its own proxy keeps that proxy.",
    words:
      "browser my computer internet connection proxy home ip address residential datacenter site blocked blocks refuses access denied captcha country region vpn",
  },
  "agent.new-chat": {
    title: "New chat",
    place: `${AGENT} > Advanced`,
    about:
      "The agent starts fresh in the main chat and can still look up old messages when it needs to. Side threads and its setup stay.",
    words: "reset clear context forget conversation fresh",
  },
  "agent.delete-history": {
    title: "Delete history",
    place: `${AGENT} > Advanced. On a joined server, only the owner, an admin, or a member who can manage this agent sees this row.`,
    about: "Permanently deletes this agent's chat history (keeps its profile, instructions, skills and setup).",
    words: "delete wipe erase clear chat history messages permanently",
  },
  "agent.starts-new-chats": {
    title: "Agent starts new chats",
    place: `${AGENT} > Advanced. On a joined server, only the owner or an admin can change this.`,
    about: "Let the agent start a new chat by itself when the context is full.",
    words: "context compaction reset",
  },
  "agent.plan-card": {
    title: "Show the plan before long tasks",
    place: `${AGENT} > Advanced. On a joined server, only the owner or an admin can change this.`,
    about: "Before a long task, the agent shows its plan.",
    words: "plan card confirm before start",
  },
  "agent.auto-continue": {
    title: "Continue unfinished work",
    place: `${AGENT} > Advanced. On a joined server, only the owner or an admin can change this.`,
    about:
      "After a reply, OpenBot checks if the request is done and can start the agent again. When off, the agent stops after its reply. It still continues after a lost connection.",
    words: "finish check second reply automatic continuation stop extra turns disable off",
  },
  "agent.email-send": {
    title: "Send email without asking",
    place: `${AGENT} > Advanced (shown when Server settings > General > Email is on). Only the owner or an admin can change this.`,
    about: "Let this agent send emails directly without showing an approval card first.",
    words: "email mail send automatic auto approve without asking draft",
  },
  "agent.compaction-size": {
    title: "Compact chats at",
    place: `${AGENT} > Advanced. On a joined server, only the owner or an admin can change this.`,
    about:
      'The size at which the older turns of this agent\'s chats are summed up. A lower size uses fewer tokens. "Same as provider" uses the size in Server settings > Providers. Only for Claude, ChatGPT, OpenCode, Antigravity, Pi, Inception, DeepSeek and OpenRouter.',
    words: "context size token limit compaction threshold window usage cost long chat automatic",
  },
  "agent.builtin-memory": {
    title: "Memory source",
    place: `${AGENT} > Knows > Memory (on older servers: ${AGENT} > Advanced > OpenBot memory). On the phone app: agent settings > Advanced > Behavior > Memory. On a joined server, only the owner or an admin can change this.`,
    about:
      "Choose where this agent keeps memory: OpenBot built-in memory, Hindsight (cloud account or self-hosted server URL and API key), Mem0, or Off. Turning OpenBot memory off keeps previously saved memories.",
    words: "memory mem0 hindsight openviking provider external self hosted remember disable off source",
  },
  "agent.delete": {
    title: "Delete agent",
    place: `${AGENT} > Advanced (on the phone app: bottom of the agent's Info screen). On a joined server, only the owner or an admin can delete an agent.`,
    about: "Delete this agent from the server (you can also duplicate or hide an agent from its sidebar menu).",
    words: "delete remove agent duplicate hide",
  },
};

export interface SettingLinkSummary {
  id: SettingLinkId;
  title: string;
  place: string;
  about: string;
  steps?: string;
}

export function settingLinkSummary(id: SettingLinkId): SettingLinkSummary {
  const { title, place, phonePlace, about, steps } = SETTING_LINKS[id];
  return { id, title, place: phonePlace ? `${place} ${phonePlace}` : place, about, ...(steps ? { steps } : {}) };
}

export function settingLinkDetails(id: SettingLinkId): string | undefined {
  return SETTING_LINKS[id].details;
}

const ACCESS_LEVEL_NAMES: Record<AgentPermissionLevel, string> = {
  workspace: "Workspace only",
  ask: "Ask first",
  full: "Full access",
};

export function agentAccessSummary(
  summary: SettingLinkSummary,
  levels: readonly AgentPermissionLevel[],
): SettingLinkSummary {
  if (summary.id !== "agent.access" || levels.length === AGENT_PERMISSION_LEVELS.length) return summary;
  const choices = levels.map((level) => ACCESS_LEVEL_NAMES[level]).join(", ");
  return {
    ...summary,
    about: `What the agent can do without approval. Your choices are: ${choices}. For another agent, read_agent gives its choices in permissionLevels.`,
  };
}

const terms = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length > 1);

function stem(word: string): string {
  if (word.length < 4) return word;
  const singular = word.endsWith("ies") ? `${word.slice(0, -3)}y` : word.replace(/(?<![isu])s$/u, "");
  const verb = /^(.{3,})(?:ing|ed)$/u.exec(singular)?.[1]?.replace(/([^aeioulsz])\1$/u, "$1");
  return verb !== undefined && verb.length >= 4 ? verb : singular;
}

function hits(term: string, words: readonly string[]): boolean {
  const termStem = stem(term);
  return words.some(
    (word) =>
      word === term ||
      stem(word) === termStem ||
      (term.length > 3 && word.startsWith(term)) ||
      (word.length > 3 && term.startsWith(word)),
  );
}

interface CompiledEntry {
  title: readonly string[];
  words: readonly string[];
  rest: readonly string[];
}

interface RegistryIndex {
  compiled: readonly CompiledEntry[];
  documents: ReadonlyMap<string, number>;
  size: number;
}

const registryIndexes = new WeakMap<readonly unknown[], RegistryIndex>();

function entryStems(entry: CompiledEntry, sentences: boolean): Set<string> {
  const all = sentences ? [...entry.title, ...entry.words, ...entry.rest] : [...entry.title, ...entry.words];
  return new Set(all.map(stem));
}

function registryIndex<T>(
  items: readonly T[],
  toEntry: (item: T) => SettingLinkEntry,
  sentences: boolean,
): RegistryIndex {
  const cached = registryIndexes.get(items);
  if (cached) return cached;
  const compiled = items.map((item) => {
    const entry = toEntry(item);
    return {
      title: terms(entry.title),
      words: terms(entry.words),
      rest: sentences ? terms(`${entry.about} ${entry.details ?? ""} ${entry.place}`) : [],
    };
  });
  const documents = new Map<string, number>();
  for (const entry of compiled)
    for (const token of entryStems(entry, sentences)) documents.set(token, (documents.get(token) ?? 0) + 1);
  const index = { compiled, documents, size: compiled.length };
  registryIndexes.set(items, index);
  return index;
}

function idfWeight(index: RegistryIndex, term: string): number {
  const count = index.documents.get(stem(term)) ?? 0;
  if (count === 0 || index.size <= 1) return 1;
  return Math.max(0.25, Math.log((index.size + 1) / (count + 0.5)) / Math.log((index.size + 1) / 1.5));
}

function score(
  queryTerms: readonly string[],
  compiled: CompiledEntry,
  index: RegistryIndex,
  sentences: boolean,
): number {
  let total = 0;
  for (const term of queryTerms) {
    let field = 0;
    if (hits(term, compiled.title)) field = 3;
    else if (hits(term, compiled.words)) field = 2;
    else if (sentences && term.length > 2 && hits(term, compiled.rest)) field = 1;
    if (field > 0) total += field * idfWeight(index, term);
  }
  return total;
}

function rank<T>(
  items: readonly T[],
  entry: (item: T) => SettingLinkEntry,
  queryTerms: readonly string[],
  limit: number,
  sentences: boolean,
  allItems: readonly T[] = items,
) {
  if (queryTerms.length === 0) return [];
  const index = registryIndex(allItems, entry, sentences);
  const positions = allItems === items ? null : new Map(allItems.map((item, position) => [item, position]));
  return items
    .map((item, position) => {
      const compiled = index.compiled[positions ? (positions.get(item) ?? 0) : position];
      return { item, score: compiled ? score(queryTerms, compiled, index, sentences) : 0 };
    })
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((match) => match.item);
}

const normalized = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s-]+/gu, " ")
    .trim();
const proactivityNames = [
  "proactive",
  "follow up",
  "followup",
  ...TRANSLATED_LOCALES.flatMap((locale) =>
    [settingName("followUps.title", locale), settingName("followUps.list", locale)].map(normalized),
  ),
];

const USAGE_METRICS = ["usage", "tokens", "cost", "costs"];
const USAGE_SETTINGS: readonly SettingLinkId[] = ["agent.compaction-size"];
const USAGE_WORDS = [...USAGE_METRICS, ...terms("token by per agent agents server page show open statistics")];

function isUsagePageQuery(query: readonly string[]): boolean {
  return query.some((term) => USAGE_METRICS.includes(term)) && query.every((term) => USAGE_WORDS.includes(term));
}

function asksAboutDataPrivacy(query: readonly string[]): boolean {
  return (
    query.some((term) => hits(term, ["telemetry", "privacy"])) || (query.includes("data") && query.includes("sharing"))
  );
}

function asksAboutAnalytics(query: readonly string[]): boolean {
  return asksAboutDataPrivacy(query) || query.some((term) => hits(term, ["analytics", "tracking"]));
}

const VOICE_WORDS = terms("voice speech speak talk mic microphone listening");
const VOICE_PAUSE_WORDS = terms(
  "pause silence silent quiet wait delay timeout duration detection cut cuts interrupt early soon finish split sentence auto",
);

function asksAboutVoicePause(query: readonly string[]): boolean {
  return (
    query.join(" ").includes("pause before send") ||
    (query.some((term) => hits(term, VOICE_WORDS)) && query.some((term) => hits(term, VOICE_PAUSE_WORDS)))
  );
}

const LIMITED_SETTINGS: Partial<Record<SettingLinkId, (query: readonly string[]) => boolean>> = {
  "general.analytics": asksAboutAnalytics,
  "voice.meet-model": (query) => query.some((term) => hits(term, ["meet", "meeting"])),
  "voice.turn-pause": asksAboutVoicePause,
};

const SETTING_LINK_RESULTS = 7;
const FILLER_WORDS = terms("an and as at by for from in is it its me my of on or own the to with");

export function searchSettingLinks(query: string): SettingLinkSummary[] {
  const queryTerms = terms(query);
  const ids = isUsagePageQuery(queryTerms)
    ? USAGE_SETTINGS
    : SETTING_LINK_IDS.filter((id) => LIMITED_SETTINGS[id]?.(queryTerms) ?? true);
  const namedTerms = queryTerms.filter((term) => !FILLER_WORDS.includes(term));
  const ranked = rank(ids, (id) => SETTING_LINKS[id], namedTerms, SETTING_LINK_RESULTS, true, SETTING_LINK_IDS);
  const text = normalized(query);
  if (proactivityNames.some((name) => text.includes(name)))
    return [
      settingLinkSummary("proactivity.enabled"),
      ...ranked.filter((id) => id !== "proactivity.enabled").map(settingLinkSummary),
    ].slice(0, SETTING_LINK_RESULTS);
  return ranked.map(settingLinkSummary);
}

const SERVER_BUTTON =
  "the server button at the bottom of the narrow bar on the left, below Settings (Open server menu for <server name>)";
const SERVER_LIST = `On a computer: ${SERVER_BUTTON}, then point to the server in Servers (in the Server rail layout: right-click the server in the server list on the left)`;
const SERVER_SETTINGS =
  "Server settings (the server button at the bottom of the narrow bar on the left > point to the server > Server settings; in the Server rail layout: right-click the server, then Server settings)";
const PHONE_SERVERS = "On the phone app: in Servers, touch and hold the server";

export type ServerPlace = Omit<SettingLinkEntry, "words">;

interface NameKeys {
  computer: SettingNameKey;
  phone?: PhoneSettingNameKey;
}

const SERVER_SETTINGS_NAME: NameKeys = {
  computer: "server.rail.settings",
  phone: "mobile.server.drawer.serverSettings",
};
const GENERAL_SECTION: NameKeys = { computer: "server.settings.generalTitle" };
const PERSONALITY_SECTION: NameKeys = {
  computer: "server.settings.personalityTitle",
  phone: "mobile.server.route.personality",
};
const MEMBERS_SECTION: NameKeys = {
  computer: "server.settings.membersTitle",
  phone: "mobile.server.settings.members",
};
const PERMISSIONS_SECTION: NameKeys = {
  computer: "server.settings.rolesTitle",
  phone: "mobile.server.route.roles",
};
const AUDIT_SECTION: NameKeys = {
  computer: "server.settings.auditTitle",
  phone: "mobile.server.route.audit",
};
const REMOTE_DESKTOP_SECTION: NameKeys = {
  computer: "server.settings.desktopTitle",
  phone: "mobile.app.route.remoteDesktop",
};
const STORAGE_SECTION: NameKeys = {
  computer: "server.settings.storageTitle",
  phone: "mobile.server.settings.storage",
};
const SITES_SECTION: NameKeys = {
  computer: "server.settings.hostedSitesTitle",
  phone: "mobile.server.settings.sites",
};
const ROUTINES_SECTION: NameKeys = {
  computer: "server.settings.routinesTitle",
};
const TRANSFER_SECTION: NameKeys = {
  computer: "server.settings.transferTitle",
  phone: "mobile.server.settings.transfer",
};
const IMPORT_SECTION: NameKeys = {
  computer: "server.settings.importTitle",
  phone: "mobile.server.settings.importAgents",
};
const VAULT_SECTION: NameKeys = { computer: "server.settings.vaultTitle", phone: "mobile.server.settings.vault" };
const MCP_SECTION: NameKeys = { computer: "server.mcp.title", phone: "mobile.server.incomingMcp.title" };
const PROVIDERS_SECTION: NameKeys = {
  computer: "server.settings.providersTitle",
  phone: "mobile.server.settings.providers",
};
const AGENT_DEFAULTS_SECTION: NameKeys = {
  computer: "server.settings.agentDefaultsTitle",
  phone: "mobile.server.route.agents",
};
const MEMORY_SECTION: NameKeys = { computer: "server.settings.memoryTitle", phone: "mobile.server.route.agents" };
const UPDATES_SECTION: NameKeys = {
  computer: "server.settings.updatesTitle",
  phone: "mobile.server.settings.updates",
};
const BROWSER_PROFILES_SECTION: NameKeys = {
  computer: "browser.profiles.title",
  phone: "mobile.server.route.browserProfiles",
};
const GOOGLE_APPS_SECTION: NameKeys = {
  computer: "settings.googleApps.title",
  phone: "mobile.server.route.googleApps",
};
const EXPERIMENTAL_SECTION: NameKeys = {
  computer: "server.settings.experimentalTitle",
  phone: "mobile.server.route.experimental",
};

interface ServerPlaceEntry extends SettingLinkEntry {
  section?: NameKeys;
  matchesQuery?: (query: readonly string[]) => boolean;
  foundWithoutServerWord?: readonly string[];
  shownBesideOthers?: true;
  answersProviderAccountQuestion?: true;
}

const PROVIDER_WORDS: readonly string[] = [
  ...AGENT_PROVIDERS.filter((provider) => provider !== "acp"),
  "anthropic",
  "openai",
  "chatgpt",
  "gemini",
  "xai",
];
const PROVIDER_NAMES = PICKER_PROVIDERS.map(agentProviderName).join(", ");
const ACCOUNT_WORDS = ["account", "subscription"];
const SERVER_TERMS = ["server", "computer", "machine", "device", "laptop", "macbook", "imac", "mac", "pc", "vps"];
const OWN_COMPUTER_TERMS = ["computer", "machine", "laptop", "macbook", "imac", "mac", "pc"];
const COMPUTER_SHARING_TERMS = ["share", "sharing", "let", "allow", "connect", "user", "ask", "approval", "revoke"];
const PEOPLE_TERMS = ["team", "people", "person", "member", "friend", "colleague", "coworker", "family"];
const withPlurals = (words: readonly string[]) => words.flatMap((word) => [word, `${word}s`]);
const AGENT_PERMISSION_WORDS = [...withPlurals(["role", "permission", "member"]), "visibility"];
const PERMITTED_PEOPLE_WORDS = [
  ...withPlurals([...PEOPLE_TERMS, "user", "client", "customer", "guest", "employee", "partner", "student"]),
  ...withPlurals(["husband", "spouse", "parent", "kid", "child"]),
  "wife",
  "children",
  "staff",
  "someone",
  "somebody",
  "who",
  "invite",
  "invited",
  "invitation",
  "everyone",
  "restrict",
  "restricted",
];
const REMOTE_DESKTOP_TOOLS = ["sunshine", "moonlight", "vnc", "rdp"];
const REMOTE_DESKTOP_ACTIONS = ["control", "screen"];
const UPDATE_WORDS = ["update", "updating", "upgrade", "version", "latest", "newest", "outdated"];
const UPDATED_ON_SERVER_WORDS = ["openbot", "model", "models"];
const PROXY_WORDS = ["proxy", "proxies", "socks", "socks5", "residential"];
const BROWSER_NETWORK_WORDS = ["network", "vpn", "ip", "country", "region"];
const GOOGLE_APP_WORDS = ["google", "gmail", "calendar", "drive"];
const CREDIT_WORDS = ["credit", "credits"];
const GOOGLE_APP_USE_WORDS = [
  ...CREDIT_WORDS,
  ...["call", "calls", "limit", "limits", "quota", "usage", "cost", "price", "stopped"],
];
const OTHER_SUGGESTION_WORDS = ["skill", "skills", "learning", "memory", "proactivity", "proactive"];
const TYPING_HELP_WORDS = ["autocomplete", "autocompletion", "ghost"];
const GEMINI_LIVE_KEY_WORDS = ["live", "voice", "realtime", "conversation", "api", "key", "keys"];
const VOICE_AUDIO_WORDS = ["audio", "recording", "recordings", "transcript", "transcripts"];
const VOICE_AUDIO_USE_WORDS = ["voice", "speech", "spoken", "send", "hear", "hears", "listen", "model", "models"];
const MESSAGING_APP_WORDS = ["discord", "slack", "telegram"];

function asksAboutGoogleAppUse(query: readonly string[]): boolean {
  return (
    (query.includes("google") && query.some((term) => ["app", "apps"].includes(term))) ||
    (query.some((term) => GOOGLE_APP_WORDS.includes(term)) &&
      query.some((term) => GOOGLE_APP_USE_WORDS.includes(term))) ||
    (query.includes("server") && query.some((term) => CREDIT_WORDS.includes(term)))
  );
}

function asksAboutVoiceAudio(query: readonly string[]): boolean {
  return (
    query.some((term) => VOICE_AUDIO_WORDS.includes(term)) && query.some((term) => VOICE_AUDIO_USE_WORDS.includes(term))
  );
}

function asksAboutNextMessage(query: readonly string[]): boolean {
  if (query.some((term) => TYPING_HELP_WORDS.includes(term))) return true;
  return (
    query.some((term) => term.startsWith("suggest")) && !query.some((term) => OTHER_SUGGESTION_WORDS.includes(term))
  );
}

const SERVER_PLACES: readonly ServerPlaceEntry[] = [
  {
    title: "Add a server",
    place:
      "On a computer: the server button at the bottom of the narrow bar on the left, below Settings (Open server menu for <server name>) > Add a server, or Add remote server when no plans show. In the Server rail layout, use the + button at the bottom of the server list instead; with plans, it opens Add a server directly. Add a server opens Run OpenBot 24/7 on an external server, with hosted server plans. In it, Other options > New server on another computer gives one install command for a Linux computer or VPS that the user owns (Ubuntu 24.04 or 26.04). When no plans show, New server on another computer is in that menu itself. New server on another computer is only in the desktop app, not in the browser at openbot.run/app. On the phone app: Servers > Add a server, for a hosted server.",
    about:
      "A server that runs 24/7 on another computer, so that agents, routines and chat apps such as WhatsApp keep working while this computer is off. The user runs the install command as root on that computer, then opens the new server and connects a provider and apps there. When the user gives the SSH address, create_server_install_command makes the same command for you to run over SSH. Never run it, or `openbot logout`, on the computer that you run on: it is already connected.",
    words:
      "24 add new another install setup create always online run running keep alive offline off away cloud hosted hosting headless linux ubuntu external own",
  },
  {
    title: "Server name and logo",
    section: GENERAL_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > General > Identity. On the phone app: Server settings > tap the server name or logo at the top.`,
    about: "Only the owner or an admin. Rename the server, upload or remove its logo, or choose its shape and color.",
    words: "rename name logo icon avatar shape color identity",
  },
  {
    title: "Signal server",
    section: GENERAL_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > General > Connection > Signal server. On the phone app: Server settings > Signal server.`,
    about:
      "Only the owner or an admin (when multiple Signal regions are available). Choose Automatic (nearest) or a specific Signal relay region (Helsinki, San Jose, Sydney, Singapore, Tokyo, São Paulo) with live latency measurements.",
    words: "signal region relay latency helsinki san jose sydney singapore tokyo sao paulo connection",
    foundWithoutServerWord: ["signal", "relay", "latency"],
  },
  {
    title: "Load remote content in chats",
    section: GENERAL_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > General > Privacy > Load remote content in chats. On the phone app: Server settings > Agents > Load remote content in chats.`,
    about:
      "Only the owner or an admin. Controls whether chats automatically load remote images and site icons for everyone on the server; when off, they appear as links and diagrams/pages load only on click or tap.",
    words: "remote content images icons external pictures load block",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["remote", "external"])) &&
      query.some((term) => hits(term, ["content", "image", "images", "picture", "pictures", "icon", "icons"])),
  },
  {
    title: "Change the server key",
    section: GENERAL_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > General > Server key > Change the server key. On the phone app: Server settings > Manage > Change key.`,
    about:
      "Only the owner. Rotates the server's cryptographic identity key. Paired apps migrate automatically; old Mobile Connect links stop working.",
    words: "rotate key server key security identity",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["rotate", "rotation", "change"])) &&
      query.some((term) => hits(term, SERVER_TERMS)) &&
      query.some((term) => hits(term, ["key", "keys"])),
  },
  {
    title: "Make this a new server",
    section: GENERAL_SECTION,
    place: `Desktop app only (local server): ${SERVER_SETTINGS} > General > Make this a new server.`,
    about:
      "Only the owner. Gives a cloned computer (for example after macOS Migration Assistant) a fresh server ID and key without affecting the original machine.",
    words: "clone cloned migration assistant duplicate fresh id new server",
    foundWithoutServerWord: ["migration", "cloned"],
  },
  {
    title: "Remove server",
    section: GENERAL_SECTION,
    place: `${SERVER_LIST} > Remove server, or ${SERVER_SETTINGS} > General > Remove server. ${PHONE_SERVERS} > Remove server (or Server settings > Manage > Remove server).`,
    about:
      "Only the owner. Removes a remote server from the account for all members and ends remote access, for example the server of an old computer that is not used now. It works also when that computer is off. Files and chats on that computer stay. To use it again: turn on Publish this server on that computer, or, when it has no OpenBot window, run `openbot mobile-connect` there. Other members need a new invitation. For a local server, use Delete server in General (moves to trash; default local server has a 30-day restore window).",
    words: "delete forget rid replace unregister old previous trash",
  },
  {
    title: "Leave server",
    section: GENERAL_SECTION,
    place: `${SERVER_LIST} > Leave server, or ${SERVER_SETTINGS} > General > Leave server. ${PHONE_SERVERS} > Leave server (or Server settings > Manage > Leave server).`,
    about: "A member who is not the owner removes a joined server from their own server list. The server stays.",
    words: "quit exit joined membership",
  },
  {
    title: "Publish this server",
    section: MEMBERS_SECTION,
    place: `On the computer that runs the server: ${SERVER_SETTINGS} > Members > Access > Publish this server.`,
    about:
      "Only on the computer that runs the server, by its owner. On: the user's phone, the browser extension, the web app at openbot.run/app and the user's other computers can open this server, and invited people can join it. That computer must stay on, awake and with OpenBot open. Another computer cannot turn it on; when a server of the user's own other computer shows as offline or does not connect, the user turns it on there. Off: only this computer uses the server.",
    words:
      "publish published unpublished reachable reach online offline remote access share sharing other devices device phone mobile extension web another second",
    foundWithoutServerWord: ["publish", "published", "reachable"],
  },
  {
    title: "Invite people and manage members",
    section: MEMBERS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Members > Invite people. On the phone app: Server settings > Members > + (Invite people).`,
    about:
      "Only the owner or an admin (on a published server). Invite people by Email, Invite link, Perma link (no expiry) or QR code as Admin or Member, revoke pending invitations, change member roles, assign custom agent roles, or remove members.",
    words: "invite invitation members member admin perma link qr revoke team people",
    foundWithoutServerWord: ["invite", "invitation", "invitations", "members"],
  },
  {
    title: "Company sign-in (SSO and SCIM)",
    section: MEMBERS_SECTION,
    place: `Desktop app only (published server): ${SERVER_SETTINGS} > Members > Company sign-in.`,
    about:
      "Only the owner. Configure OIDC Single sign-on (Entra ID, Okta, Google Workspace or custom OIDC) with DNS TXT verification and Test sign-in, and generate or revoke a SCIM bearer token and URL for automatic user sync.",
    words: "sso scim oidc single sign on okta entra google workspace enterprise provisioning sync company",
    foundWithoutServerWord: ["sso", "scim", "oidc", "okta", "entra"],
    shownBesideOthers: true,
  },
  {
    title: "Transfer ownership",
    section: MEMBERS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Members > Ownership > Transfer ownership…. On the phone app: Server settings > Members > tap yourself > Transfer ownership.`,
    about:
      "Only the owner (non-hosted remote servers). Sends a 7-day ownership transfer request by email; when accepted, all server data stays and the previous owner loses access. Can be canceled while pending.",
    words: "transfer ownership owner hand over handover email",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["ownership", "owner"])) &&
      query.some((term) => hits(term, ["transfer", "change", "give", "hand"])),
    shownBesideOthers: true,
  },
  {
    title: "Personality: Response style",
    section: PERSONALITY_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Personality > Agents > Response style. On the phone app: Server settings > Agents > Agent personality.`,
    about:
      "Only the owner or an admin. Choose Natural (short status updates while agents work) or Classic (a single final answer) for all agents on the server.",
    words: "personality response style natural classic verbose updates status tone",
    foundWithoutServerWord: ["personality", "natural", "classic"],
  },
  {
    title: "Personality: About me and rules",
    section: PERSONALITY_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Personality > Agents > Custom behavior. On the phone app: Server settings > Agents > About me and rules.`,
    about:
      "Only the owner or an admin. Set shared instructions (About me and Rules for every agent) that every agent on the server reads; an agent's own profile and instruction file win on conflicts.",
    words: "shared instructions about me user rules every agent global prompt personality custom behavior",
    matchesQuery: (query) =>
      (query.some((term) => hits(term, ["shared", "global", "every", "all", "custom"])) &&
        query.some((term) => hits(term, ["instruction", "instructions", "rule", "rules", "behavior"]))) ||
      query.join(" ").includes("about me"),
    shownBesideOthers: true,
  },
  {
    title: "Audit log",
    section: AUDIT_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Audit log. On the phone app: Server settings > Audit log.`,
    about:
      "Only the owner or an admin (remote servers). Shows the newest 500 changes to members, roles and agent access, with search and filters (All changes, Members, Roles, Agent access).",
    words: "audit log history compliance security changes members roles access",
    foundWithoutServerWord: ["audit"],
    shownBesideOthers: true,
  },
  {
    title: "Storage and machine alerts",
    section: STORAGE_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Storage (usage, All files, Clean up, and Machine CPU/Memory/Disk alerts). On the phone app: Server settings > Storage (breakdown, files, Clean up).`,
    about:
      "Any member can view storage usage; only the owner or an admin can delete files, run Clean up (caches, logs, old provider runtimes, App Studio tools), and on a computer configure Machine CPU, Memory and Disk alert thresholds.",
    words: "storage disk space cleanup clean cache logs cpu ram memory machine alerts resources",
    foundWithoutServerWord: ["storage", "disk", "cleanup", "cpu"],
    shownBesideOthers: true,
  },
  {
    title: "Background processes",
    section: STORAGE_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Storage > Background processes. On the phone app: Server settings > Agents > Background processes.`,
    about:
      "Only the owner or an admin. Lists running background programs started by agents (command, agent, elapsed time, open ports) with a Stop button.",
    words: "background processes running programs ports kill stop daemon",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["process", "processes", "daemon", "ports"])) &&
      query.some((term) => hits(term, ["background", "running", "stop", "kill", "agent", "server"])),
    shownBesideOthers: true,
  },
  {
    title: "Data retention",
    section: STORAGE_SECTION,
    place: `On a computer (desktop and web client; not on the phone app): ${SERVER_SETTINGS} > Storage > Data retention.`,
    about:
      "Only the owner or an admin. Turn on Automatic cleanup (daily) with Archive after and Delete after windows, Delete related files, toggles for Side threads, Automatic memories, Main chat messages, Channel messages, and Routine and workflow history, plus Review changes preview.",
    words: "retention archive expire cleanup auto delete old chats history messages",
    foundWithoutServerWord: ["retention"],
    shownBesideOthers: true,
  },
  {
    title: "Sites",
    section: SITES_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Sites. On the phone app: Server settings > Sites.`,
    about:
      "Any member can view and open static sites and shared App Studio apps published to openbot.site from this server. Only the owner or an admin can delete sites, manage live app credit caps and explore/remix visibility, or buy extra site slots with credits (computer only).",
    words: "sites site hosted publish static web app slots remix live",
    foundWithoutServerWord: ["sites"],
  },
  {
    title: "Calendar feed",
    section: ROUTINES_SECTION,
    place: `Desktop app only (local server): ${SERVER_SETTINGS} > Routines > Calendar feed.`,
    about:
      "Only the local server owner. Generates a private local-only iCal URL (127.0.0.1) showing the next 30 days of scheduled routine runs for Apple Calendar or another local calendar app, for all agents or one agent.",
    words: "ical ics calendar feed routines subscribe apple calendar",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["ical", "ics", "feed"])) &&
      query.some((term) => hits(term, ["calendar", "routine", "routines", "schedule"])),
    shownBesideOthers: true,
  },
  {
    title: "Remote desktop",
    section: REMOTE_DESKTOP_SECTION,
    place: `To control a joined server's computer: in the desktop app, open a chat on that server, then the monitor button in the chat header (Open remote control). On the phone app: open the server menu (Open servers), then Control computer. To choose who can control a computer: on that computer, ${SERVER_SETTINGS} > Remote desktop > Who can control this computer. On Windows/Linux desktop and web, the owner of a joined server also sees ${SERVER_SETTINGS} > Remote desktop > Remote control > Let members control this computer.`,
    about:
      "Shows the screen of the computer that runs a server, and the user controls it from another computer or the phone. OpenBot uses Sunshine for it, with no separate password. On the computer that runs the server, its owner chooses Who can control this computer (Only the owner, Owner and admins, or All members), can turn on Ask on this computer, and can Stop all remote control.",
    words: ["remote desktop control screen sharing mouse keyboard", ...REMOTE_DESKTOP_TOOLS].join(" "),
    matchesQuery: (query) =>
      query.some((term) => REMOTE_DESKTOP_TOOLS.includes(term)) ||
      query.join(" ").includes("remote desktop") ||
      (query.some((term) => hits(term, ["remote", ...SERVER_TERMS])) &&
        query.some((term) => REMOTE_DESKTOP_ACTIONS.includes(term))),
    shownBesideOthers: true,
  },
  {
    title: "Transfer",
    section: TRANSFER_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Transfer. On the phone app: Server settings > Transfer.`,
    about:
      "Owners and admins move agents (with skills, routines, memories, files, optional chat history, channel messages and server preferences, as Templates or Everything) to another server: export and import a .zip file, or use Copy to another server directly on desktop and phone (not in the web client).",
    words: "move migrate migration export copy zip backup another server templates",
  },
  {
    title: "Import",
    section: IMPORT_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Import. On the phone app: the server's Server settings > Import agents.`,
    about:
      "Any member copies agents from another app into this server: Grok Bot (an export agent there makes a .zip file) or Hermes Agent (a .zip file, or its folder on the server for owners/admins). Owners and admins also see Another OpenBot computer, which opens Transfer. The user sees every item before anything changes.",
    words: "importing grok hermes bot bring",
    foundWithoutServerWord: ["import", "hermes"],
  },
  {
    title: "Usage",
    place:
      "Desktop app and web client: in the narrow bar on the left, select More > Usage, or select Usage directly if pinned. Phone app: open the server sidebar and select Usage. If hidden, use Edit sidebar to pin Usage.",
    about:
      "Shows token counts and estimated costs for the selected server, with a breakdown by agent (each agent's settings also has a Usage row).",
    words: USAGE_WORDS.join(" "),
    matchesQuery: (query) => isUsagePageQuery(query) || (query.includes("usage") && !asksAboutDataPrivacy(query)),
    shownBesideOthers: true,
  },
  {
    title: "Vault",
    section: VAULT_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Vault. On the phone app: Server settings > Vault (cannot reveal saved secrets on phone). The API keys filter shows saved keys with Copy API key and Copy variable name.`,
    about:
      "Only the owner or an admin. Stores logins (with Two-step TOTP codes and CSV import), payment cards (with Pay without asking per-payment and daily USD limits), contact info, API keys (including keys saved with save_api_key), per-agent access scoping, Stripe Link (desktop local server only), and Crypto wallet (NEAR Intents, desktop and web). A Marketplace app does not read the Vault: copy the key here and paste it in Marketplace > Apps.",
    words:
      "vault api key keys token tokens secret secrets password passwords credential credentials totp 2fa csv card limit link near crypto wallet",
    foundWithoutServerWord: [
      "vault",
      "api",
      "key",
      "keys",
      "token",
      "secret",
      "credential",
      "password",
      "totp",
      "2fa",
      "near",
      "crypto",
    ],
  },
  {
    title: "Google apps",
    section: GOOGLE_APPS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Google apps. On the phone app: the server's Server settings > Google apps.`,
    about:
      "Only the owner or an admin, and only on a server with OpenBot 0.88.0 or newer; a member asks the owner. The calls that agents make to Gmail, Google Calendar and Google Drive this month. Each server gets free calls each month; after them, calls use the server's OpenBot credits. When the server has no credits or reaches its monthly credit limit, these calls stop. Here the owner or admin changes the monthly credit limit, moves personal credits (phone) or buys credits (computer).",
    words: ["buy balance", ...GOOGLE_APP_WORDS, ...GOOGLE_APP_USE_WORDS].join(" "),
    matchesQuery: asksAboutGoogleAppUse,
    shownBesideOthers: true,
  },
  {
    title: "MCP access",
    section: MCP_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > MCP access. On the phone app: Server settings > MCP access. For an external app, select New connection. For another OpenBot server, look for Server links (Linked servers on the phone) or Connect to another server.`,
    about:
      "Only the owner or an admin can let an external app or another OpenBot server send tasks to OpenBot agents and read their replies, and view Recent activity. Choose only the agents and permissions the app needs. For an app on another computer or in the cloud, select On another computer or in the cloud (on the phone: Use the public HTTPS address for this key). The server must be signed in to OpenBot. The key is shown only once. To let OpenBot use an external app instead, go to Marketplace > Apps.",
    words: "incoming inbound connection endpoint external app apps api key keys scopes https origin link linked",
    matchesQuery: (query) =>
      (query.includes("mcp") && !query.includes("marketplace")) ||
      (query.includes("api") && query.includes("access")) ||
      ((query.includes("server") || query.includes("servers")) &&
        query.some((term) => ["link", "links", "linked", "linking"].includes(term))) ||
      (query.some((term) => hits(term, ["incoming", "inbound", "external"])) &&
        query.some((term) => hits(term, ["connection", "endpoint", "app", "apps"]))),
  },
  {
    title: "Permissions",
    section: PERMISSIONS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Permissions. To give a role to a member: Server settings > Members > the role menu beside the person's name > Roles. On the phone app: the server's Server settings > Permissions, and Members > the member > Roles.`,
    about:
      "Only the owner or an admin; a member asks the owner. Chooses which agents the members see and use: No access, Can view, Can chat or Can manage for each agent. An agent with no level under Everyone is Can manage for all members. A member gets the highest access of Everyone and of their roles; owners and admins can use all agents. To let a person use only one agent: under Everyone, set each agent that shows there to No access, then select Add agents and add all the others, also that one, with No access. This changes all members, so give the others a role for the agents that they need. Then select Create role, name it, select Add agents, choose the one agent with Can chat, and give the role to the person in Members. The person must have the server role Member, not Admin, and no role that gives other agents.",
    words: [...AGENT_PERMISSION_WORDS, ...PERMITTED_PEOPLE_WORDS].join(" "),
    matchesQuery: (query) =>
      query.some((term) => AGENT_PERMISSION_WORDS.includes(term)) ||
      (query.some((term) => PERMITTED_PEOPLE_WORDS.includes(term)) &&
        query.some((term) => ["agent", "agents", "server", "servers"].includes(term))),
    shownBesideOthers: true,
  },
  {
    title: "Use my Claude Code setup",
    section: PROVIDERS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Providers > Claude > Use my Claude Code setup.`,
    about:
      "Only the owner or an admin. On: Claude agents load the CLAUDE.md, skills, agents, hooks and plugins from ~/.claude on that server. Off, the default: each turn sends a shorter prompt. Workspace files load either way. A member asks the owner.",
    words: "claude code claude.md home user own personal setup config hooks plugins skills load",
    foundWithoutServerWord: ["claude"],
  },
  {
    title: "Send voice as audio",
    section: PROVIDERS_SECTION,
    place: `On a computer (also in a browser at openbot.run/app): ${SERVER_SETTINGS} > Providers > the provider > Voice > Send voice as audio.`,
    about:
      "Only the owner or an admin, for each provider; a member asks the owner. Off by default. On: in a voice conversation, the model gets the voice recording with the transcript, so it can correct errors in the transcript. The switch shows only for a provider that has a model that can hear audio.",
    words: [...VOICE_AUDIO_WORDS, ...VOICE_AUDIO_USE_WORDS].join(" "),
    matchesQuery: asksAboutVoiceAudio,
    shownBesideOthers: true,
  },
  {
    title: "Suggest the next message",
    section: PROVIDERS_SECTION,
    place: `On a computer (also in a browser at openbot.run/app): ${SERVER_SETTINGS} > Providers > the provider, such as Claude or ChatGPT > Suggestions > Suggest the next message. On the phone app: Server settings > Providers > the provider > Suggest the next message.`,
    about: `Only the owner or an admin; a member asks the owner. On, the default: after an agent replies in its main chat, the empty message field can show a suggested next message in gray. Tab puts it in the field on a computer, and a space on the phone. A suggestion does not show after each reply. Each suggestion uses one more short model request. It is one switch for the whole server: the user changes it once, on the page of any of these providers, and it applies to all of them: ${PROMPT_SUGGESTION_PROVIDERS.map(agentProviderName).join(", ")}.`,
    words: ["suggest reply prompt composer gray grey text tab", ...TYPING_HELP_WORDS].join(" "),
    matchesQuery: asksAboutNextMessage,
    shownBesideOthers: true,
  },
  {
    title: "Email",
    section: GENERAL_SECTION,
    place:
      "On a computer (desktop and openbot.run/app): More > Email (or pinned in the left bar). With no mailbox, an owner or admin selects Connect an email account; with a mailbox, the mailbox menu has Add account. When Email is not shown, turn on Server settings > General > Email first (and choose Default mailbox there when multiple accounts exist). On the phone app: open Email from the server sidebar or Server settings > Experimental > Email (toggling Email on/off is computer-only).",
    about:
      "Only an owner or an admin connects a mailbox; a member asks them. Every member of the server reads and sends from it, and agents use it with their email tools. It needs an email account with IMAP and SMTP. OpenBot finds the server settings of many providers; some providers, such as Gmail, need an app password (Make an app password). Outlook.com and Microsoft 365 take no password in OpenBot: Connect opens the Microsoft page, and the user signs in there.",
    words: "email emails mail mailbox mailboxes inbox inboxes imap smtp gmail outlook hotmail default",
    foundWithoutServerWord: ["email", "mail", "mailbox", "inbox", "imap", "smtp", "gmail", "outlook", "hotmail"],
  },
  {
    title: "CRM",
    section: EXPERIMENTAL_SECTION,
    place: `On a computer (also in a browser at openbot.run/app): ${SERVER_SETTINGS} > Experimental > CRM turns it on. Then the CRM page is in More (the button after the page buttons at the top of the narrow bar on the left) > CRM, and in that bar when it is pinned. The phone app has no CRM page.`,
    about:
      "Only the owner or an admin turns on and opens the CRM; it is off by default. It keeps customers, plans and payments. To let an agent use it: CRM > Suggestions > the button with the number of agents > choose Suggest changes for the agent, or Edit customers to let it change customers without approval. The plug button (Connectors) copies customers and payments from Stripe.",
    words: "crm customer customers client clients lead leads stripe experimental",
    foundWithoutServerWord: ["crm"],
  },
  {
    title: "App Studio",
    section: EXPERIMENTAL_SECTION,
    place: `On a computer (desktop and web client; not on the phone app): ${SERVER_SETTINGS} > Experimental > Features > App Studio turns it on for all members. Then open More > App Studio (or pin it in the left bar).`,
    about:
      "Only the owner or an admin turns App Studio on or off. Lets members build, preview, export, share live and remix interactive web apps and 2D/3D/Godot games with agents.",
    words:
      "app studio game studio build games interactive web apps share friends multiplayer leaderboard poll survey prototype remix godot experimental",
    foundWithoutServerWord: ["studio", "game", "games", "interactive", "remix", "godot", "multiplayer"],
    shownBesideOthers: true,
  },
  {
    title: "Background compaction",
    section: EXPERIMENTAL_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Experimental > Features > Background compaction. On the phone app: Server settings > Providers > Claude or Pi > Background compaction.`,
    about:
      "Only the owner or an admin. Lets Claude and Pi agents prepare a conversation compaction in the background while they work.",
    words: "background compaction summarize context claude pi experimental",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["compaction", "compact"])) &&
      query.some((term) => hits(term, ["background", "experimental", "cache"])),
    shownBesideOthers: true,
  },
  {
    title: "Providers",
    section: PROVIDERS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Providers > the provider. On the phone app: Server settings > Providers.`,
    about: `Only the owner or an admin signs in or configures a provider; a member asks the owner. OpenBot supports these providers: ${PROVIDER_NAMES}. Here the owner or admin also sets Default provider/model for new agents, enables/deletes a provider CLI, saves a provider API key, updates provider runtimes, hides/shows Models, sets Environment variables, sets Compact chats at, and configures Prompt cache (1 hour and Compact before the cache expires for Claude and Pi).`,
    words: [
      "provider providers supported available list sign signin login connect default api key models environment variables prompt cache ttl runtime",
      ...PROVIDER_WORDS,
    ].join(" "),
    foundWithoutServerWord: ["provider", "ttl", ...PROVIDER_WORDS],
  },
  {
    title: "Custom providers",
    section: PROVIDERS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Providers > Custom providers. On the phone app: Server settings > Providers > Custom providers.`,
    about:
      "Only the owner or an admin. Add OpenAI-compatible endpoints (presets for Ollama, LM Studio, or any custom endpoint), choose the harness (OpenCode or Pi), auto-discover models, configure context window/output/reasoning/inputs, and set custom HTTP headers.",
    words: "custom provider ollama lm studio lmstudio openai compatible local endpoint gateway headers opencode pi",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["ollama", "lmstudio", "gateway"])) ||
      (query.includes("lm") && query.includes("studio")) ||
      (query.some((term) => hits(term, ["custom", "openai", "local", "compatible", "self"])) &&
        query.some((term) => hits(term, ["provider", "providers", "endpoint", "model", "models"]))),
    shownBesideOthers: true,
  },
  {
    title: "Local detection, ACP registry, and custom agents",
    section: PROVIDERS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Providers > Local detection (computer/web only), and Providers > Agents > ACP registry or Custom agents. On the phone app: Server settings > Providers > Agents > ACP registry or Add custom agent.`,
    about:
      "Only the owner or an admin. Local detection scans for local model servers and CLI agents (with custom server addresses and folders). ACP registry searches, installs and updates external ACP agents (such as Cursor, Goose, Copilot CLI). Custom agents registers a custom ACP CLI command with args, environment variables and optional usage command.",
    words: "acp registry custom agent agents cli local detection scan goose cursor copilot",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["acp", "goose"])) ||
      (query.some((term) => hits(term, ["custom", "external", "cli"])) &&
        query.some((term) => hits(term, ["agent", "agents", "registry"]))) ||
      (query.includes("local") && query.some((term) => hits(term, ["detection", "detect", "scan"]))),
    shownBesideOthers: true,
  },
  {
    title: "Provider accounts",
    section: PROVIDERS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Providers > the provider, such as Claude or ChatGPT > Accounts > Add account, Add account with API key, or Add account with code. On the phone app: Server settings > Providers > the provider > Accounts.`,
    about:
      "Only the owner or an admin of the server. Add multiple accounts or API-key accounts of a provider, choose Pool accounts and pool strategy (Fill first vs Spread), Leave out of pool / Put back in pool per account, Reset usage when supported, rename, disconnect or remove accounts.",
    words: ["account accounts subscription pool strategy fill spread reset usage code", ...PROVIDER_WORDS].join(" "),
    answersProviderAccountQuestion: true,
  },
  {
    title: "Timezone",
    section: AGENT_DEFAULTS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Agent defaults > Threads and timezone > Timezone. On the phone app: Server settings > Timezone.`,
    about:
      "Only the owner or an admin. Default timezone for new routines when no timezone is specified, and the browser timezone after restart on a server.",
    words: "timezone time zone clock utc schedule routine",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["timezone", "utc"])) || query.join(" ").includes("time zone"),
    shownBesideOthers: true,
  },
  {
    title: "Parallel threads",
    section: AGENT_DEFAULTS_SECTION,
    place: `For one agent, on the phone app: the agent's settings > Advanced > Behavior > Parallel threads. For all agents, on a computer: ${SERVER_SETTINGS} > Agent defaults > Parallel threads per agent and Threads at the same time. On the phone app: the server's Server settings > Agents.`,
    about:
      "Only the owner or an admin changes these rows; a member asks the owner. How many threads of an agent run at the same time; the others wait. An agent's Parallel threads on Default uses the server's Parallel threads per agent, which is 4 until it is changed. Parallel threads per agent applies to each agent with no limit of its own, and Threads at the same time limits all agent threads of the server; more threads use more memory. A provider that runs one turn at a time runs one thread at a time.",
    words: "parallel concurrent concurrency simultaneous simultaneously threads task tasks",
    foundWithoutServerWord: ["parallel", "concurrent", "concurrency", "simultaneous", "simultaneously"],
  },
  {
    title: "Server agent defaults",
    section: AGENT_DEFAULTS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Agent defaults (Models > Model and effort, Threads and timezone > Agents on this server, Credits, Speech recognition, Google Meet, Defaults, Git commits, Agent voices). On the phone app: Server settings > Agents.`,
    about:
      "Only the owner or an admin. Set server-wide defaults and Set all for Local scripts (Off/View only/Full + hourly request limit), Agent starts new chats, Show the plan before long tasks (with auto-start delay), Steer agents while they work, Credit OpenBot in git commits (co-author), Agents on this server limit, Credits spending approval (allow credits, spend threshold, ask when needed), remote server Speech recognition and Google Meet STT models, and on computer bulk Model and effort and Agent voices.",
    words:
      "defaults agent limit max agents co author authored coauthor git commits credits approval threshold spend plan auto start steer local scripts hourly rate bulk models voices",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["coauthor", "coauthored"])) ||
      (query.includes("co") && query.some((term) => hits(term, ["author", "authored"]))) ||
      (query.some((term) => hits(term, ["agent", "agents"])) &&
        query.some((term) => hits(term, ["limit", "defaults", "bulk", "voices", "credits"]))) ||
      (query.some((term) => hits(term, ["credit", "credits"])) &&
        query.some((term) => hits(term, ["approval", "approve", "threshold", "spend", "spending"]))) ||
      (query.includes("git") && query.some((term) => hits(term, ["commit", "commits", "credit", "trailer"]))),
    shownBesideOthers: true,
  },
  {
    title: "Gemini live voice key of a server",
    section: AGENT_DEFAULTS_SECTION,
    place: `On a computer (also in a browser at openbot.run/app): ${SERVER_SETTINGS} > Agent defaults > Gemini live voice.`,
    about:
      "Only the owner or an admin, and only for a server on another computer; a member asks the owner. The Gemini API key that voice conversations with Gemini 4 Live use on that server. The voice, the requests and the replies go to Google. For the server on this computer, the key is in Settings > Voice > Gemini live voice.",
    words: ["gemini", ...GEMINI_LIVE_KEY_WORDS].join(" "),
    matchesQuery: (query) => query.includes("gemini") && query.some((term) => GEMINI_LIVE_KEY_WORDS.includes(term)),
    shownBesideOthers: true,
  },
  {
    title: "Skill learning",
    section: MEMORY_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Memory > Skill learning. On the phone app: the server's Server settings > Agents > Skill learning.`,
    about:
      "Only the owner or an admin; a member asks the owner. For all agents of the server. Automatic, the default: agents save what they learn as skills, and a card with Save and Skip shows only when a skill could not be saved. Ask first: that card shows for each skill suggestion. Off: no skill suggestions and no cards. Saved skills stay.",
    words: "skill skills learning learn suggestion suggestions card cards popup save skip prompt automatic ask",
    foundWithoutServerWord: ["skill", "learning", "suggestion", "popup", "skip", "prompt"],
  },
  {
    title: "Memory review",
    section: MEMORY_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Memory > Memory review. On the phone app: the server's Server settings > Agents > Memory review.`,
    about:
      "Only the owner or an admin; a member asks the owner. How often agents of the server look back over their chats in the background to save lasting facts and to find skills. Off stops this background review and its skill suggestions; agents still save a memory when the user asks.",
    words: "memory memories review background remember facts turns interval",
    foundWithoutServerWord: ["review", "background"],
  },
  {
    title: "Memory limits and browsing learning",
    section: MEMORY_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Memory (Memories per agent, Skills per agent, Browsing > Learn from my browsing). On the phone app: Server settings > Agents.`,
    about:
      "Only the owner or an admin. Set the maximum Memories per agent and Skills per agent on the server, and turn Learn from my browsing on or off (when on, agents learn how sites work from pages and buttons you use during browser takeovers; typed text is not kept).",
    words: "memory limit memories per agent skill limit skills per agent browsing learn takeover",
    matchesQuery: (query) =>
      (query.some((term) => hits(term, ["memory", "memories", "skill", "skills"])) &&
        query.some((term) => hits(term, ["limit", "limits", "max", "maximum", "cap"]))) ||
      (query.some((term) => hits(term, ["browsing", "browse"])) &&
        query.some((term) => hits(term, ["learn", "learning", "memory", "memories"]))),
    shownBesideOthers: true,
  },
  {
    title: "Updates",
    section: UPDATES_SECTION,
    place: `For a joined server, on a computer (also in a browser at openbot.run/app): ${SERVER_SETTINGS} > Updates > Check for updates, then Update when idle. On the phone app: the server's Server settings > Updates, with the same buttons. In the desktop app on the computer that runs the server, use OpenBot Settings > Updates instead.`,
    about:
      "Updates OpenBot on the server that runs the agents, and lets owners/admins toggle Early access, Download updates automatically, Install updates automatically, Restart now, or Cancel update. The app on the user's computer has its own version and its own updates, so after an app update the server can still be on an old version, without new features and models. A member can request an update when idle if the server allows it, or asks the owner. The restart disconnects members briefly.",
    words: UPDATE_WORDS.join(" "),
    matchesQuery: (query) =>
      query.some((term) => hits(term, UPDATE_WORDS)) &&
      query.some((term) => hits(term, SERVER_TERMS) || UPDATED_ON_SERVER_WORDS.includes(term)),
    shownBesideOthers: true,
  },
  {
    title: "Browser profiles",
    section: BROWSER_PROFILES_SECTION,
    place: `On a computer (desktop and openbot.run/app): ${SERVER_SETTINGS} > Browser profiles > Profiles. On the phone app: Server settings > Browser profiles > Profiles.`,
    about:
      "Only the owner or an admin. Create, rename, recolor, assign agents to, Clear data on, or delete isolated OpenBot browser profiles (each keeps separate sign-ins and cookies, alongside the Shared default profile).",
    words: "browser profiles profile cookies sign in isolated clear data shared add create",
    matchesQuery: (query) =>
      query.includes("browser") &&
      query.some((term) => hits(term, ["profile", "profiles", "clear", "isolated", "separate"])),
  },
  {
    title: "Browser proxy",
    section: BROWSER_PROFILES_SECTION,
    place: `On a computer (also in a browser at openbot.run/app): ${SERVER_SETTINGS} > Browser profiles. Type a Profile name and select Add. Then, in the menu of that profile: Proxy > New proxy…, and type the address (such as http://127.0.0.1:8080 or socks5://user:password@host:1080), or choose Use your computer… (desktop app on a remote server) to route that profile through a member's own computer connection. On the phone app: Server settings > Browser profiles > Add profile > Proxy. Last, select that profile in the agent's settings > Browser > Browser profile (on the phone app: Agent info > Advanced > Browser profile), or move the agent with set_browser_profile when asked.`,
    about:
      "Only the owner or an admin; a member asks them (a member shares their own computer from the desktop app). The OpenBot browser opens the pages of that profile through the proxy, also when the proxy of the computer is off. The Shared profile and Only this agent cannot have a proxy of their own: they use the proxy settings of the computer that runs OpenBot. To send every profile without its own proxy through a person's own computer, use the switch Browse through my computer at the top of Browser profiles or in the agent's settings > Browser (joined server, turned on in the desktop app). HTTPS_PROXY in the variables of a provider applies only to that provider and the commands of its agents, not to the browser. A new profile has no sign-ins, so the user signs in to sites again. 127.0.0.1 is the computer that runs OpenBot.",
    words: ["browser profile", ...PROXY_WORDS, ...BROWSER_NETWORK_WORDS].join(" "),
    matchesQuery: (query) =>
      query.some((term) => PROXY_WORDS.includes(term)) ||
      (query.includes("browser") && query.some((term) => BROWSER_NETWORK_WORDS.includes(term))),
    shownBesideOthers: true,
  },
  {
    title: "Switch server",
    place: `On a computer: ${SERVER_BUTTON}. It shows the picture of the open server. Click it, then click a server in Servers. Ctrl+1 to Ctrl+9 (Command+1 to Command+9 on a Mac) open the servers in that order. In that menu, Server layout > Server rail shows all servers as a list on the left instead.`,
    about: "Each server has its own agents, chats and settings. The desktop app shows one server at a time.",
    words: "switch change select pick list menu rail layout other",
  },
  {
    title: "Share this computer with agents",
    section: GENERAL_SECTION,
    place: `In the OpenBot desktop app on the computer to share: open the server that runs the agent, then ${SERVER_SETTINGS} > General > Your computer > Share this computer with agents (when on: Approval, Use without my message and Computer name). The desktop app and that server must be version 0.90.0 or later. Use without my message needs a newer version of both, and does not show when that server is older. The web app at openbot.run/app and the phone app do not have it.`,
    about:
      "Each member, for their own computer. On: the agents of that server can use this computer for the member who turned it on (run commands, read and write files, open links, take screenshots, and Computer Use when it is ready), with Approval set to Ask each time or Full access. Without more, an agent uses it only for a direct chat message of that member. Use without my message (No agents, Chosen agents or All agents; off by default) also lets those agents use it in routines, in channels, for other agents and for other members. Work that starts from an email, a webhook, an outside chat, a script or a connected MCP app never uses it, and no setting changes that. For work with nobody at the computer, Approval must be Full access, because Ask each time opens a question on that screen. In Ask each time, the choice Allow this agent until you stop sharing stops the questions for that agent. To get the questions again, the user turns Share this computer with agents off and on again, or quits OpenBot on that computer and opens it again. This applies to all agents: no control does it for one agent. The server of this computer does not show it: its agents already run on this computer.",
    words:
      "sharing shared let allow use connected user approval ask always undo reset revoke computer name without message routine channel unattended automatic",
    matchesQuery: (query) =>
      query.some((term) => hits(term, OWN_COMPUTER_TERMS)) &&
      query.some((term) => hits(term, COMPUTER_SHARING_TERMS)) &&
      (query.some((term) => hits(term, ["agent"])) || !query.some((term) => hits(term, PEOPLE_TERMS))),
    shownBesideOthers: true,
  },
  {
    title: "WhatsApp: Personal number",
    place:
      "On a computer, in the OpenBot app (also in a browser at openbot.run/app): Marketplace > Apps > WhatsApp, then the Personal number switch under the linked number. On the phone app: Marketplace > Apps > WhatsApp > Personal number.",
    about:
      "Only the owner or an admin. On: only the user's “Message yourself” chat and the people that the user allowed reach the agents; unknown people get no reply and no code, and the waiting code requests are deleted. Off: each unknown person who writes gets a code (“This number answers only people that its owner allowed. Give the owner this code”), and the user approves them in Requests. To stop all replies of the number, also to allowed people: Pause on a computer, or turn off Answer messages on the phone app. WhatsApp also supports WhatsApp Agent mode (direct key-based agent link) alongside the linked-number mode, plus customizable Status messages.",
    words:
      "code codes pairing pair unknown stranger strangers sender senders contact contacts reply replies answer automatic auto stop block ignore allow allowed people request requests private personal own agent mode",
    matchesQuery: (query) => query.some((term) => term.startsWith("whatsapp")),
    shownBesideOthers: true,
  },
  {
    title: "WhatsApp: Read only",
    place:
      "On a computer, in the OpenBot app (also in a browser at openbot.run/app): Marketplace > Apps > WhatsApp, then the list on the row of the contact or group in the section Who can write to (the number). On the phone app: Marketplace > Apps > WhatsApp, then tap the contact or group.",
    about:
      "Only the owner or an admin. For one allowed contact or group. Read only: agents read the chat, and OpenBot never replies or posts there. To let OpenBot reply again, on a computer select Can give work for a contact, or Mentions only or Every message for a group; on the phone app tap Let it give work. An agent can ask to turn Read only on, but cannot turn it off.",
    words:
      "read only readonly contact contacts group groups chat reply replies answer answers post send write again allow access silent stop work mention mentions",
    matchesQuery: (query) => query.some((term) => term.startsWith("whatsapp")),
    shownBesideOthers: true,
  },
  {
    title: "Messaging apps: Discord, Slack, and Telegram",
    place:
      "On a computer (desktop and openbot.run/app) and on the phone app: Marketplace > Apps > Discord, Slack, or Telegram.",
    about:
      "Only the owner or an admin connects and configures messaging apps. Discord supports multiple servers, Allowed roles (Who can talk to OpenBot: Everyone or selected roles), an orchestrator agent, Pause/Resume and Reconnect. Slack supports multiple workspaces, orchestrator agent and Pause/Resume. Telegram supports direct and group chats by link/QR, orchestrator agent and Pause/Resume. All messaging apps also let you customize Status messages.",
    words:
      "discord slack telegram messaging roles allowed who can talk pause resume status messages group workspace orchestrator",
    matchesQuery: (query) => query.some((term) => MESSAGING_APP_WORDS.includes(term)),
    shownBesideOthers: true,
  },
];

interface FilteredPlaceEntry extends SettingLinkEntry {
  matchesQuery?: (query: readonly string[]) => boolean;
}

const HANDOFF_WORDS = ["handoff", "handoffs", "handover", "handovers"];
const DELEGATION_WORDS = ["assignment", "assignments", "delegation", "delegations"];
const LIMIT_WORDS = ["limit", "limits", "maximum", "max"];

function asksAboutChannelHandoffs(query: readonly string[]): boolean {
  const names = (words: readonly string[]) => query.some((term) => words.includes(term));
  if (names(HANDOFF_WORDS) || /\b(hand (off|over)|per request)\b/u.test(query.join(" "))) return true;
  if (names(DELEGATION_WORDS)) return names([...LIMIT_WORDS, "automatic", "channel"]);
  return names(["channel", "channels"]) && names([...LIMIT_WORDS, "setting", "settings"]);
}

const CHAT_PLACES: readonly FilteredPlaceEntry[] = [
  {
    title: "Threads",
    place:
      "In the agent's chat, the chat header: + (New thread) starts a thread, and the thread menu shows the thread tabs, New thread and All threads. On a message: Branch in new thread. On the phone app: touch the agent's name at the top of the chat for Main chat, New thread and All threads.",
    about:
      "More conversations with the same agent beside its main chat, for example for parallel work. Each thread has its own conversation and context: it does not see the messages of the main chat or of other threads, except the messages that a branch copies. All threads share the agent's memories, skills, settings and working directory.",
    words: "parallel side tab tabs branch fork session sessions conversation",
  },
  {
    title: "App Studio",
    place:
      "On a computer (desktop and web client): open App Studio in the left navigation bar (or More > App Studio). If it is not shown, a server owner or admin turns it on under Server settings > Experimental > Features > App Studio.",
    about:
      "Build interactive web apps, tools, and 2D/3D/Godot games with agents without writing code. Includes instant live preview, version History, live multiplayer rooms/polls/leaderboards, and one-click Share links for friends to play or remix.",
    words:
      "app studio game studio build web app interactive game games mini app share friends multiplayer room poll survey leaderboard remix history",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["studio", "game", "games", "interactive", "remix", "godot", "multiplayer"])) ||
      (query.some((term) => hits(term, ["build", "make", "create", "mini"])) &&
        query.some((term) => hits(term, ["app", "apps"]))),
  },
  {
    title: "Side questions",
    place:
      "On a computer (desktop and web client): Add to prompt (+) > Side question in the message box. On the phone app: swipe a chat (configured in Settings > Gestures) or open Side question from the chat.",
    about:
      "Ask the agent a quick question in a side pane using its chat history, memories and current running progress without interrupting an active turn or adding to the main chat context.",
    words: "side question quick ask without interrupting parallel pane",
    matchesQuery: (query) =>
      query.join(" ").includes("side question") || (query.includes("side") && query.includes("ask")),
  },
  {
    title: "Pinned messages and reactions",
    place:
      "In any chat: hover or open the menu on a message to Pin/Unpin or add an emoji reaction; click the pin icon in the chat header to view all pinned messages.",
    about: "Keep important decisions, plans or results pinned at the top of a chat, and react to messages with emoji.",
    words: "pin pinned unpin emoji reaction reactions bookmark",
  },
  {
    title: "Voice conversation",
    place:
      "On a computer: in an agent or channel chat or a thread, the voice button beside the microphone (Start voice conversation). In the web app, a new thread shows it after the first message. The voice bar has Mute the microphone, Interrupt, End voice conversation, and How you talk: the sound wave icon (Open microphone) or the hand icon (Push to talk). On the phone app: in a chat with an agent or a channel, with an empty message box, the voice button in place of Send (Start a voice conversation). When the phone has no voice yet, it opens Settings > Voice. The button shows only where voice is available.",
    about:
      'A continuous spoken conversation with the agent: OpenBot listens, the agent replies aloud, then OpenBot listens again, with no dictation for each message. To end it hands-free, the user says only a goodbye, such as "bye", "hang up" or "that\'s all, thanks"; thanks alone does not end it, and work that the agent does continues. It uses the voices of Settings > Voice. GPT live voice, an OpenAI voice with a ChatGPT sign-in, is optional, not required.',
    words:
      "talk talking speak spoken live realtime continuous handsfree hands call microphone listen hang hangup goodbye bye end",
  },
  {
    title: "Google Meet",
    place:
      "In an agent's chat: paste a Google Meet link or type /meet <url>. Use /meet leave to leave, /meet reconnect to reconnect, or /meet retry <id> to retry. Configure the default transcription model in OpenBot Settings > Voice > Google Meet (or Server settings > Agent defaults > Google Meet on a remote server), or switch models in the live transcript panel header.",
    about:
      "An agent joins a Google Meet call, transcribes live with speaker labels in a side panel, answers requests during the call, and posts meeting notes.",
    words: "google meet meeting call join transcript transcribe notes /meet",
    matchesQuery: (query) => query.some((term) => ["meet", "meeting", "meetings"].includes(term)),
  },
  {
    title: "Handoffs per request",
    place:
      "On a computer (also in a browser at openbot.run/app): open the channel, click its name at the top to open Channel settings, then Handoffs per request. On the phone app: open the channel, tap its name at the top, then Handoffs per request, then Save channel. An archived channel does not have the row. If another channel does not have it, update OpenBot on that computer or phone.",
    about:
      "For one channel: how many times its agents can hand work to each other for one request before the task stops and waits for the user. The choices are 8 (default), 16, 32 and 64. Only a person who can chat with every member of the channel can change it. A new limit does not start a stopped task again: on a computer, Continue for longer on the card of the stopped task sets a higher limit and continues the task.",
    words: ["channel limits automatic hand over", ...HANDOFF_WORDS, ...DELEGATION_WORDS].join(" "),
    matchesQuery: asksAboutChannelHandoffs,
  },
  {
    title: "Lead, browser, memory, and context",
    place:
      "On a computer (desktop and web client): click the channel name at the top to open Channel settings (archive/delete or restore a channel from its sidebar menu). On the phone app: tap the channel name at the top for Channel Info (including Delete channel).",
    about:
      "Configure channel picture, Name, Title, Instructions, Members and Lead agent, No reply from an agent (Wait for me, Retry then backup model, or Retry then ask channel lead), Agents at once, Folders (admin-only), Memories, Routines, New conversation, Compact context, and Delete history (admin-only). On desktop and web only: Browser access (Every member, one agent, or No one) and Keep memories in this channel. Channels do not have a separate per-channel notification level switch in Channel settings (use Notification rules > Exceptions).",
    words:
      "channel lead members instructions browser isolate isolated memory folders routines parallel agents once retry fallback backup compact clear delete archive restore",
    matchesQuery: (query) =>
      query.some((term) => ["channel", "channels"].includes(term)) &&
      query.some((term) =>
        hits(term, [
          "lead",
          "member",
          "instruction",
          "browser",
          "memory",
          "folder",
          "routine",
          "parallel",
          "reply",
          "compact",
          "clear",
          "delete",
          "archive",
          "restore",
          "option",
          "setting",
        ]),
      ),
  },
  {
    title: "Skill picker",
    place:
      "On a computer: type $ in the message box to choose a skill, or use Add to prompt (+) > Use a skill. On the phone app: type $ in the message box, or use Use skill or app.",
    about:
      "$ picks one of the agent's skills for the message. The $ cannot be changed to / or to another character: no setting for it exists. Typing / does not open this list: most text that starts with / goes to the agent's provider, and the provider decides what it does.",
    words: "skill prefix invoke invocation dollar slash",
  },
  {
    title: "Workflows",
    place:
      "Desktop app and web client: select Workflows in the narrow bar on the left (or More > Workflows). On the phone app: open the server sidebar > Workflows.",
    about:
      "Visual multi-step node canvas chaining triggers (manual, schedule, webhook, GitHub, Discord, Telegram, Slack, Email), agents, LLM steps, conditions, approvals, media models, and outputs, with run history and version history.",
    words: "workflow workflows canvas automation pipeline trigger node nodes runs",
  },
  {
    title: "Dashboards and reports",
    place:
      "Desktop app and web client: select Dashboard in the narrow bar on the left (or More > Dashboard). On the phone app: open the server sidebar > Dashboard.",
    about:
      "Agent-built recurring metric cards, custom card tabs and HTML report pages that can be refreshed, updated on request, popped out, or published as links.",
    words: "dashboard dashboards report reports cards metrics chart charts",
  },
  {
    title: "Tables",
    place:
      "Desktop app and web client: open from a shared table card or link in chat, or via agent settings > Knows > Tables (owner/admin). Not on the left bar or phone sidebar.",
    about:
      "Server-scoped structured SQLite data tables shared across agents and edited by users and agents (using openbot.list_tables, query_data, execute_data).",
    words: "table tables database sqlite shared data rows spreadsheet",
    matchesQuery: (query) => query.some((term) => hits(term, ["table", "tables", "sqlite", "spreadsheet"])),
  },
  {
    title: "Schedule",
    place:
      "Desktop app and web client: select Schedule in the narrow bar on the left (or More > Schedule). On the phone app: open the server sidebar > Schedule.",
    about: "Server-wide calendar showing all scheduled agent/channel routines and scheduled workflows.",
    words: "schedule calendar routines upcoming runs",
  },
  {
    title: "Files, Library, and Agent Terminal",
    place:
      "In an agent's chat right side panel: Files (attachments and workspace browser) and Terminal (built-in terminal, desktop local server only; not in channels, remote servers, web or mobile). For all server files and favorites: left bar > Library (mobile: server sidebar > Library).",
    about: "Browse chat attachments, agent workspace files, the server-wide Library, or open a local agent terminal.",
    words: "files library terminal shell console xterm workspace attachments favorites",
    matchesQuery: (query) => query.some((term) => hits(term, ["library", "terminal", "xterm"])),
  },
  {
    title: "Browser extension",
    place:
      "Chrome toolbar > OpenBot side panel > Settings gear (Tab sharing, Allowed sites, Icon animations, Analytics). Approve or unsnooze extension sign-in requests in OpenBot Settings > Profile.",
    about:
      "Chat with agents and channels from the Chrome side panel, switch servers, share browser tabs with agents using a per-site allowlist and approval prompts, and use @openbot replies on X/Twitter.",
    words: "chrome extension browser side panel share tab tabs allowlist twitter x.com @openbot",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["extension", "sidepanel"])) ||
      (query.includes("chrome") && query.some((term) => hits(term, ["tab", "tabs", "panel", "share"]))),
  },
  {
    title: "Obsidian plugin",
    place: "Install the OpenBot plugin in Obsidian and open the OpenBot sidebar pane.",
    about: "Chat with OpenBot agents directly inside Obsidian and share the open note or selected text.",
    words: "obsidian plugin note notes markdown vault sidebar",
    matchesQuery: (query) => query.some((term) => hits(term, ["obsidian"])),
  },
  {
    title: "Wrapped",
    place: "Desktop app and web client: open the server menu at the bottom of the narrow bar on the left > Wrapped.",
    about: "Yearly activity recap for the server showing usage highlights.",
    words: "wrapped recap year review summary stats",
    matchesQuery: (query) => query.some((term) => hits(term, ["wrapped", "recap"])),
  },
];

const CAR_WORDS = ["carplay", "car", "cars", "driving"];
const ONE_SPEAKER_WORDS = [
  "only",
  "recognize",
  "recognise",
  "identify",
  "identification",
  "verification",
  "isolate",
  "isolation",
  "filter",
  "profile",
  "noise",
  "people",
];

const PHONE_PLACES: readonly FilteredPlaceEntry[] = [
  {
    title: "Shortcuts",
    place:
      "Only on the iPhone app with iOS 26 or later, in the personal settings, not in Server settings: open the server menu (Open servers) and tap the user's name at the bottom to open Settings, then Widgets and shortcuts > Shortcuts. When Settings has no Widgets and shortcuts row, Shortcuts is directly in Settings. Then tap the agent picture at the top (or None) to choose the agent that the shortcuts use. On Android, use Settings > Widgets and shortcuts > Assistant instead.",
    about:
      "The OpenBot actions of the Apple Shortcuts app, Siri and the Action Button: Talk to Agent, Dictate to Agent, Send Message, Open Agent, and List Agents. They use the agent chosen in the Shortcuts row, and so does the Ask your agent widget. iPhone can show these names in the language of the phone.",
    words: "shortcut shortcuts siri action button iphone ios dictate",
  },
  {
    title: "Android Assistant",
    place:
      "Only on the Android phone app, in personal settings (not Server settings): open the server menu (Open servers) > tap your name > Settings > Widgets and shortcuts > Assistant.",
    about:
      "Set OpenBot as the default Android digital assistant with Floating panel, Share screen, Start voice conversation, and your chosen agent.",
    words: "android assistant default digital floating panel share screen",
    matchesQuery: (query) => query.some((term) => hits(term, ["android", "assistant"])),
  },
  {
    title: "Widgets and Quick actions",
    place:
      "Phone app only: add OpenBot widgets from the iOS/Android home screen or Lock Screen widget picker, manage Custom widgets in Settings > Widgets and shortcuts > Custom widgets, and configure long-press app icon Quick actions in Settings > Widgets and shortcuts.",
    about:
      "Supports Needs you, Agents, Recent chats, Routines, Custom widget (agent-made or templates), and Ask your agent (iOS) home/Lock Screen widgets, plus app-icon Quick actions.",
    words: "widget widgets lock screen home screen custom quick actions long press",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["widget", "widgets"])) || query.join(" ").includes("quick action"),
  },
  {
    title: "Apple Watch and Wear OS",
    place: "Paired Apple Watch or Wear OS watch: synced automatically when signed in to the OpenBot phone app.",
    about:
      "Companion watch apps with complications, agent snapshots, quick commands, and watch voice / live voice conversations.",
    words: "watch apple watch wear os wearos smartwatch complication",
    matchesQuery: (query) => query.some((term) => hits(term, ["watch", "wearos", "smartwatch"])),
  },
  {
    title: "Conversations (phone)",
    place: "Phone app only: personal Settings > Conversations.",
    about:
      "Choose Compact vs Full-size message box, Reply details (Show agent thinking, Show subagents, Show saved memories, Show notes from ACP agents, Full visuals, Collapse routines), Large files, and Full-quality photos.",
    words:
      "phone mobile conversations composer compact reply details full quality photos large files collapse routines",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["phone", "mobile", "iphone", "android"])) &&
      query.some((term) =>
        hits(term, ["conversation", "composer", "photo", "photos", "visual", "collapse", "routine", "large", "file"]),
      ),
  },
  {
    title: "App lock",
    place: "Phone app only: personal Settings > Privacy and security > App lock.",
    about:
      "Protect the OpenBot phone app (and its Share extension) with a PIN and Face ID / Touch ID / biometrics, with a configurable lock delay timer and Lock with phone option.",
    words: "app lock pin passcode face id touch id biometric biometrics fingerprint security phone",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["pin", "passcode", "biometric", "biometrics", "fingerprint"])) ||
      query.join(" ").includes("app lock") ||
      query.join(" ").includes("face id") ||
      query.join(" ").includes("touch id"),
  },
  {
    title: "Gestures and haptics",
    place: "Phone app only: personal Settings > Gestures.",
    about:
      "Configure chat swipe action (Side question, Threads, Browser, or Off), Drawer swipe, Pull for info, and Haptics.",
    words: "gestures swipe haptics vibration pull drawer phone",
    matchesQuery: (query) => query.some((term) => hits(term, ["gesture", "gestures", "swipe", "haptic", "haptics"])),
  },
  {
    title: "Low power mode",
    place: "Phone app only: personal Settings > Low power mode.",
    about:
      "Automatically enable low power mode at a chosen battery percentage and choose what to reduce (Animations, Chats, Files, Refresh, Haptics).",
    words: "low power battery saver drain reduce animations refresh phone",
    matchesQuery: (query) =>
      query.join(" ").includes("low power") ||
      (query.some((term) => hits(term, ["battery", "power"])) &&
        query.some((term) => hits(term, ["phone", "mobile", "saver", "drain", "low", "reduce"]))),
  },
  {
    title: "Share extension",
    place: "Phone app only: open the iOS or Android Share sheet in any app and choose OpenBot.",
    about:
      "Share text, URLs and up to 10 images, videos or files from other apps directly to an OpenBot agent or channel (respects App lock).",
    words: "share sheet extension send from other apps ios android",
    matchesQuery: (query) =>
      query.join(" ").includes("share sheet") ||
      query.join(" ").includes("share extension") ||
      (query.includes("share") && query.some((term) => hits(term, ["ios", "android", "iphone", "phone"]))),
  },
  {
    title: "Mobile notifications and Live Activities",
    place: "Phone app only: personal Settings > Notifications.",
    about:
      "Configure push notifications, message preview, notification sound, per-server notification rules and exceptions, and Live Activities (iOS) / Live updates (Android) on the Lock Screen and Dynamic Island.",
    words: "live activity activities live updates push notification sound phone lock screen",
    matchesQuery: (query) =>
      query.join(" ").includes("live activit") ||
      query.join(" ").includes("live update") ||
      (query.some((term) => hits(term, ["phone", "mobile", "ios", "android"])) &&
        query.some((term) => hits(term, ["push", "notification", "notifications"]))),
  },
  {
    title: "Edit sidebar (phone)",
    place:
      "Phone app only: open the server sidebar, long-press any tool row (Threads, Email, Schedule, Workflows, Dashboard, Marketplace, Usage, Library, Providers, Remote desktop, Members) and tap Edit sidebar or Unpin; long-press a server to Edit order or Hide.",
    about: "Pin, unpin or reorder server tools in the mobile drawer, and reorder or hide servers.",
    words: "edit sidebar pin unpin reorder hide drawer phone mobile",
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["sidebar", "drawer"])) &&
      query.some((term) => hits(term, ["phone", "mobile", "pin", "unpin", "reorder", "edit", "hide"])),
  },
  {
    title: "Only my voice",
    place: `On the phone app: Settings > Voice > Conversation > Only my voice. Download the voice model there, then tap Record my voice and read the text aloud. The desktop app does not have it. ${PHONE_VOICE_PATH}`,
    about:
      "In a voice conversation, OpenBot listens only to the user's voice, not to a TV or other people. It is off until the user records their voice. The voice profile stays on that phone. GPT live voice does not use it. The car has its own recording, in the CarPlay row.",
    words: ["voice voices speaker speakers", ...ONE_SPEAKER_WORDS].join(" "),
    matchesQuery: (query) =>
      query.some((term) => hits(term, ["voice", "speaker"])) && query.some((term) => hits(term, ONE_SPEAKER_WORDS)),
  },
  {
    title: "CarPlay",
    place: `On the iPhone app: Settings > Voice > Conversation > CarPlay. Download the voice model there, connect the iPhone to CarPlay while the car is parked, then tap Record my voice and read the text aloud. The Android app from Google Play has no Android Auto and no such row for now. ${PHONE_VOICE_PATH}`,
    about:
      "OpenBot shows on the CarPlay screen with the agents, channels and workflows of the server selected on the iPhone. CarPlay needs iOS 26.4 or later. Voice conversations in the car stay off until Only my voice in the car is on in this row: OpenBot then listens only to the user's voice from the car microphone.",
    words: ["android auto", ...CAR_WORDS].join(" "),
    matchesQuery: (query) => query.some((term) => hits(term, CAR_WORDS)) || query.join(" ").includes("android auto"),
  },
];

function rankPlaces<T extends SettingLinkEntry>(
  entries: readonly T[],
  queryTerms: readonly string[],
  limit: number,
  allEntries: readonly T[] = entries,
): ServerPlace[] {
  return rank(entries, (entry) => entry, queryTerms, limit, false, allEntries).map(({ title, place, about }) => ({
    title,
    place,
    about,
  }));
}

function searchFilteredPlaces(entries: readonly FilteredPlaceEntry[], query: string, limit: number): ServerPlace[] {
  const queryTerms = terms(query);
  const places = entries.filter(({ matchesQuery }) => !matchesQuery || matchesQuery(queryTerms));
  return rankPlaces(places, queryTerms, limit, entries);
}

export function searchPhonePlaces(query: string): ServerPlace[] {
  return searchFilteredPlaces(PHONE_PLACES, query, 3);
}

export function searchChatPlaces(query: string): ServerPlace[] {
  return searchFilteredPlaces(CHAT_PLACES, query, 3);
}

export function searchServerPlaces(query: string): ServerPlace[] {
  const queryTerms = terms(query);
  const asksAboutProviderAccount =
    queryTerms.some((term) => hits(term, ACCOUNT_WORDS)) && queryTerms.some((term) => PROVIDER_WORDS.includes(term));
  const mentionsServer = queryTerms.some((term) => hits(term, SERVER_TERMS));
  const places = SERVER_PLACES.filter(({ matchesQuery, foundWithoutServerWord, answersProviderAccountQuestion }) => {
    if (matchesQuery) return matchesQuery(queryTerms);
    return (
      mentionsServer ||
      (foundWithoutServerWord && queryTerms.some((term) => hits(term, foundWithoutServerWord))) ||
      (answersProviderAccountQuestion && asksAboutProviderAccount)
    );
  });
  if (places.length === 0) return [];
  const scored = queryTerms.filter((term) => !hits(term, SERVER_TERMS));
  const besideOthers = new Set(places.flatMap(({ title, shownBesideOthers }) => (shownBesideOthers ? [title] : [])));
  let others = 0;
  return rankPlaces(places, scored, places.length, SERVER_PLACES)
    .filter(({ title }) => besideOthers.has(title) || ++others <= 4)
    .slice(0, 5);
}

type NamesByLanguage = Partial<Record<TranslatedLocale, string>>;

export interface ServerPlaceNames {
  computer: Record<string, NamesByLanguage>;
  phone: Record<string, NamesByLanguage>;
}

function namesByLanguage(name: (locale: TranslatedLocale) => string, usual: (locale: TranslatedLocale) => string) {
  const names: NamesByLanguage = {};
  for (const locale of TRANSLATED_LOCALES) if (name(locale) !== usual(locale)) names[locale] = name(locale);
  return names;
}

export function serverPlaceNames(places: readonly ServerPlace[]): ServerPlaceNames | null {
  const titles = new Set(places.map(({ title }) => title));
  const sections = SERVER_PLACES.flatMap(({ title, section }) => (section && titles.has(title) ? [section] : []));
  if (sections.length === 0) return null;
  const names: ServerPlaceNames = { computer: {}, phone: {} };
  for (const { computer, phone } of new Set([SERVER_SETTINGS_NAME, ...sections])) {
    const computerName = (locale: TranslatedLocale) => settingName(computer, locale);
    const english = computerName("en");
    names.computer[english] = namesByLanguage(computerName, () => english);
    if (!phone) continue;
    const phoneName = (locale: TranslatedLocale) => settingName(phone, locale);
    const phoneEnglish = phoneName("en");
    const different = namesByLanguage(phoneName, phoneEnglish === english ? computerName : () => phoneEnglish);
    if (Object.keys(different).length > 0) names.phone[phoneEnglish] = different;
  }
  return names;
}
