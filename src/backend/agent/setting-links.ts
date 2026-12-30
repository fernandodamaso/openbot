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
const AGENT = "agent settings (side panel of the agent's chat)";
const PHONE_VOICE_PATH =
  "On the phone, Voice is in the personal settings, not in Server settings: open the server menu (Open servers) and tap the user's name at the bottom to open Settings.";

const SETTING_LINKS: Record<SettingLinkId, SettingLinkEntry & { steps?: string }> = {
  "general.send-shortcut": {
    title: "Send shortcut",
    place: `${APP} > General`,
    about: "Which keys send a message: Enter, or Cmd/Ctrl+Enter.",
    words: "enter key newline keyboard composer submit",
  },
  "general.sort-chats": {
    title: "Sort chats",
    place: `${APP} > General`,
    about: "The order of the chats in the sidebar.",
    words: "sidebar order recent manual list",
  },
  "general.agent-steps": {
    title: "Show agent steps",
    place: `On a computer: ${APP} > General. On the phone app: Settings > Appearance > the Chat tab > Reply details > Show agent thinking, Show subagents and Show saved memories.`,
    about:
      "Show or hide the steps and tool calls of an agent in the chat. On the phone app, the switches hide the steps row and the thinking, the subagents row and the saved memories row. The progress messages that an agent writes stay in the chat.",
    words: "tool calls thinking progress activity details verbose hide",
  },
  "general.compact-message-actions": {
    title: "Compact message actions",
    place: `${APP} > General`,
    about: "Show the copy, retry and other buttons of a message only on hover.",
    words: "buttons hover copy retry toolbar",
  },
  "general.external-links": {
    title: "Open external links in",
    place: `${APP} > General`,
    about: "Open links from chats in the OpenBot browser or the default browser of the computer.",
    words: "links browser chrome safari default open url",
  },
  "general.analytics": {
    title: "Link analytics to my account",
    place:
      "Desktop app: Settings > General > Permissions. Web client: Settings > Preferences. Phone app: Settings > Privacy and security.",
    about:
      "Links analytics to your account ID and email on this device. When you turn it off, OpenBot still sends basic usage data with a random install ID.",
    words: "privacy data sharing telemetry tracking",
  },
  "appearance.theme": {
    title: "Theme",
    place: `${APP} > Appearance`,
    about: "Light, dark or system colors.",
    words: "dark mode light mode night colors",
  },
  "appearance.language": {
    title: "Language",
    place: `${APP} > Appearance`,
    about: "The language of the OpenBot menus, buttons and messages.",
    words: "translation locale interface english polish german spanish french",
  },
  "appearance.interface-size": {
    title: "Interface size",
    place: `${APP} > Appearance`,
    about: "The size of text and controls.",
    words: "zoom scale bigger smaller font size text size",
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
    place: `${APP} > Appearance`,
    about:
      "The color of the user's own message bubbles. People on the user's servers see it too. With None, the user's bubbles in a chat with an agent can take the agent's color.",
    words: "bubble color accent tint",
  },
  "appearance.bubble-style": {
    title: "Your bubbles",
    place: `${APP} > Appearance`,
    about:
      "The style of the user's bubbles in a chat with an agent. Solid and Tint use the user's Chat color, or the color of the agent's avatar when Chat color is None. Classic is the plain bubble with a light tint of the Chat color.",
    words: "bubble color agent color style",
  },
  "appearance.chat-background": {
    title: "Chat background",
    place: `${APP} > Appearance`,
    about: "The background picture or pattern of chats.",
    words: "wallpaper pattern image",
  },
  "appearance.chat-backdrop": {
    title: "Backdrop",
    place: `On a computer: ${APP} > Appearance > Backdrop. On the phone app: Settings > Appearance > the Backdrop tab.`,
    about:
      "A scene, picture, GIF, video or agent page behind the whole window, only on the device where it is set. None removes it. The Undo button of an agent's new backdrop shows only for a few seconds; after that, the user selects None or another backdrop here.",
    words: "scene scenes behind window animated video gif",
  },
  "appearance.logo-color": {
    title: "Logo color",
    place: `${APP} > Appearance`,
    about: "The color of the OpenBot icon in the Dock, the taskbar and the Dynamic Island.",
    words: "app icon dock icon",
  },
  "proactivity.enabled": {
    title: "Proactivity",
    place: `${APP} > Proactivity. On the phone, open Settings > Proactivity. It is in the personal settings, not in Server Settings. When the entry is absent, the server needs an update.`,
    about:
      "Choose which agents can follow up on deadlines, replies and next steps. Set alert hours and how much to alert, and allow email, a calendar or GitHub in Sources. Drafts stay private.",
    steps:
      "To add a calendar: 1. In Marketplace > Apps, connect Google Calendar or Outlook Calendar and sign in. Proactivity cannot use Apple Calendar or other calendars. 2. Open Proactivity > Sources. On a computer, select Edit next to the server; on the phone, select the server. 3. Under Check calendar meetings, select Add a calendar, then Save. Email and GitHub show on the same page after they are connected. Only the owner or an admin of the server can add these sources.",
    words: "proactive initiative follow-up followups reminders check-ins reach out suggestions automatic nudges",
  },
  "notifications.desktop": {
    title: "Desktop notifications",
    place: `${APP} > Notifications`,
    about: "Show a system notification when an agent needs attention or finishes.",
    words: "alerts notify popup banner",
  },
  "notifications.preview": {
    title: "Show message preview",
    place: `${APP} > Notifications`,
    about: "Show the start of the agent's reply in notifications.",
    words: "privacy notification text content",
  },
  "notifications.task-sound": {
    title: "Play a sound when a task finishes",
    place: `${APP} > Notifications`,
    about: "A short sound when an agent finishes a task.",
    words: "sound chime ding done audio",
  },
  "notifications.action-sounds": {
    title: "Action sounds",
    place: `${APP} > Notifications`,
    about: "Short sounds that confirm actions, such as sending a message.",
    words: "sound effects click audio feedback",
  },
  "keyboard.ask-screen": {
    title: "Ask about the screen",
    place: `${APP} > Keyboard`,
    about:
      "The shortcut that works in any app and selects a part of the screen to ask an agent about it (Option+Space on Mac, Alt+Q on Windows and Linux). A switch turns the shortcut off. To change it, the user clicks the keys and presses new ones. Only in the OpenBot desktop app.",
    words: "keyboard shortcut shortcuts hotkey hotkeys keybinding option space selection overlay raycast spotlight",
  },
  "voice.dictation": {
    title: "Dictation",
    place: `On a computer: ${APP} > Voice.`,
    about: "Speak a message instead of typing it.",
    words: "speech to text voice input microphone talk transcribe transcription whisper cloud elevenlabs groq api key",
    phonePlace: `On the phone app: Settings > Voice > Speech recognition. ${PHONE_VOICE_PATH}`,
  },
  "voice.dictation-language": {
    title: "Dictation language",
    place: `On a computer: ${APP} > Voice. The phone has its own setting: on the phone, open Settings > Voice > Dictation language, in the personal settings, not in Server Settings. When that row is missing, first select Phone recognizer in Settings > Voice > Speech recognition.`,
    about: "The language that dictation listens for.",
    words: "speech language recognition",
  },
  "voice.preferred-languages": {
    title: "Preferred languages",
    place: `On a computer: ${APP} > Voice > Preferred languages > Edit. On the phone app: Settings > Voice > Preferred languages.`,
    about:
      "The languages that the user speaks. GPT live voice expects these languages, so a short greeting is less often heard as a wrong one. It is not a full language lock, and Gemini live voice and the web client do not use it. Automatic means that no language is chosen.",
    words: "live voice conversation call wrong language english only speak greeting recognition",
    phonePlace: PHONE_VOICE_PATH,
  },
  "voice.read-replies": {
    title: "Read replies aloud",
    place: `On a computer: ${APP} > Voice. The phone app has no switch that reads replies aloud automatically: there, the user touches and holds one reply, then taps Read aloud.`,
    about: "When the user dictates a message, OpenBot reads the agent's reply aloud.",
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
    place: `${APP} > Voice`,
    about: "How fast replies are read aloud.",
    words: "tts rate faster slower",
  },
  "voice.turn-pause": {
    title: "Pause before sending",
    place: `On a computer: ${APP} > Voice.`,
    about: "How long OpenBot waits after the user stops talking in a voice conversation.",
    details:
      "OpenBot sends the words after this silence: 0.1 to 10 seconds, 1.5 by default. Choose a longer pause when OpenBot sends too early or splits a sentence. The new value applies from the next voice conversation. The computer and the phone each have their own value. GPT live voice and Gemini live voice do not use it. On a computer, it is only for Open microphone. Push to talk in the voice bar is the other way there: OpenBot listens while the user holds the button or the keys, so a stop does not send the words. The phone app has no Push to talk.",
    words:
      "voice conversation talk speak speech microphone silence silent quiet wait delay timeout duration detection cut cuts off interrupt early soon finish split sentence mid turn",
    phonePlace: `On the phone app: Settings > Voice > Conversation > Pause before sending. ${PHONE_VOICE_PATH}`,
  },
  "voice.talk-key": {
    title: "Push to talk key",
    place: `${APP} > Voice`,
    about:
      "The keys that the user holds to talk in a voice conversation with Push to talk. The user clicks the key button and presses the new keys.",
    words: "hold keyboard shortcut hotkey hotkeys keybinding ptt",
  },
  "voice.codex-live": {
    title: "GPT live voice",
    place: `On a computer: ${APP} > Voice.`,
    about:
      "Voice conversations with any agent use OpenAI live voice with a ChatGPT sign-in. The voice, the requests and the replies go to OpenAI.",
    words: "realtime live conversation talk openai chatgpt codex gpt cloud speech to speech",
    phonePlace: `On the phone app: Settings > Voice > GPT live voice. ${PHONE_VOICE_PATH}`,
  },
  "voice.gemini-live": {
    title: "Gemini live voice",
    place: `On a computer: ${APP} > Voice > Live voice. The phone app does not have it.`,
    about:
      "Voice conversations with any agent use Gemini 4 Live with a Gemini API key. The voice, the requests and the replies go to Google. For agents on this computer, the user adds the key below the switch when the switch is on. For agents on a joined server, the key of that server is used: an owner or an admin adds it in Server settings > Agent defaults.",
    words: "realtime live conversation talk gemini api key cloud speech to speech",
  },
  "voice.server": {
    title: "Voice server",
    place: `On a computer: ${APP} > Voice.`,
    about:
      "Use your own OpenAI-compatible voice server for dictation, spoken replies or both, with its address and an optional API key.",
    words: "openai compatible self hosted local whisper endpoint url address api key cloud transcription tts stt",
    phonePlace: `On the phone app: Settings > Voice > Speech recognition or Reply voice > Your voice server > Set up. ${PHONE_VOICE_PATH}`,
  },
  "phones.devices": {
    title: "Your phones",
    place: `${APP} > Mobile Connect`,
    about: "Connect the OpenBot phone app (iPhone, Android) to this computer, and see the connected phones.",
    words: "mobile iphone android ios app pair qr code",
  },
  "app.launch-at-login": {
    title: "Launch OpenBot at login",
    place: `${APP} > App behavior`,
    about: "Open OpenBot when the user signs in to the computer.",
    words: "startup autostart boot login items",
  },
  "app.restore-workspace": {
    title: "Restore the last workspace on launch",
    place: `${APP} > App behavior`,
    about: "Open the workspace and tasks of the previous session at start.",
    words: "reopen session tabs",
  },
  "app.fast-server-connection": {
    title: "Fast connection to servers",
    place: `${APP} > App behavior`,
    about: "Keep the connections to joined servers open in the background.",
    words: "remote server connection background",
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
  "island.show": {
    title: "Dynamic Island",
    place: `${APP} > Dynamic Island`,
    about: "Show agent activity and items that need attention at the top of the screen (the MacBook notch).",
    words: "notch status top of screen overlay",
  },
  "dock.show": {
    title: "Show the agent dock",
    place: `${APP} > Agent dock`,
    about: "Show the agents at the edge of the screen, for a quick chat from any app.",
    words: "dock floating edge quick chat overlay launcher",
  },
  "dock.agents": {
    title: "Agents on the dock",
    place: `${APP} > Agent dock`,
    about: "Choose which agents the dock shows.",
    words: "dock agents list",
  },
  "computer-use.permissions": {
    title: "System permissions",
    place: `${APP} > Computer Use`,
    about:
      "Shows if Computer Use is ready on this computer, and what is missing when it is not, with a button to fix it. Show it when Computer Use is not ready.",
    words: "computer use ready not ready permissions screen recording accessibility grant macos privacy driver",
  },
  "computer-use.browser-profiles": {
    title: "Use signed-in browser profiles",
    place: `${APP} > Computer Use`,
    about:
      "Let agents with Computer Use connect to Chrome or another browser where the user is already signed in, for all agents. It is not the browser profile of an agent in the OpenBot browser: agent.browser-profile is. Show it for launch_grant_required. It is only in the main window, and it must be on in OpenBot on the computer that runs that browser. The card opens the settings of the computer that shows this chat: for another computer, tell the user to open the setting there. If it is not there, that OpenBot is older than 0.93.0: ask the user to update it.",
    words: "signed in existing own chrome edge brave profile consent grant launch_grant_required remote debugging",
  },
  "updates.track": {
    title: "Early access",
    place: `${APP} > Updates`,
    about: "Get each OpenBot release while it rolls out, before most computers get it. It may be unstable.",
    words: "early access staged rollout beta preview channel version unstable",
  },
  "updates.auto-install": {
    title: "Install updates automatically",
    place: `${APP} > Updates`,
    about: "Install new OpenBot versions without a question.",
    words: "auto update upgrade",
  },
  "credits.explainer": {
    title: "What are credits?",
    place: "OpenBot > Credits (the credits button in the narrow bar on the left, or Help > What are credits?)",
    about:
      "A short explainer of OpenBot credits: they pay for pictures and videos that agents make, not for voices, chats do not use them, each media model has its own price, and packs of credits can be bought. Google app calls of agents also use the server's credits after the free calls of each month; the explainer does not show this, the Google apps server place does.",
    words: "credits credit tokens token price prices cost costs pay balance buy pack packs media picture video free",
  },
  "agent.model": {
    title: "Agent model",
    place: AGENT,
    about: "The provider and model of this agent, and its reasoning effort.",
    words: "provider claude codex gpt gemini llm reasoning effort fast mode switch model",
  },
  "agent.backup-models": {
    title: "Backup models",
    place: AGENT,
    about: "Models that the agent uses when its own model hits a usage limit or fails.",
    words: "fallback limit failover",
  },
  "agent.chat-color": {
    title: "Chat color",
    place: AGENT,
    about: "The color of this agent's chat.",
    words: "agent color bubble",
  },
  "agent.instructions": {
    title: "Instructions",
    place: AGENT,
    about: "The standing instructions of this agent: persona, rules and reply style.",
    words: "system prompt rules persona agents.md claude.md behavior",
  },
  "agent.memories": {
    title: "Memories",
    place: AGENT,
    about: "The facts that this agent remembers, to read, edit or delete.",
    words: "memory remember forget saved facts",
  },
  "agent.skills": {
    title: "Skills",
    place: AGENT,
    about: "The skills that this agent can use.",
    words: "skill plugins abilities",
  },
  "agent.routines": {
    title: "Routines",
    place: AGENT,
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
    place: AGENT,
    about: "Which messages of this agent send the user a notification.",
    words: "notifications mute quiet alerts",
  },
  "agent.access": {
    title: "Access",
    place: `${AGENT} > Permissions`,
    about:
      "What the agent can do without approval: Workspace only, Ask first or Full access. The choices depend on the provider: read_agent gives them in permissionLevels.",
    words: "permissions approvals sandbox full access ask workspace security",
  },
  "agent.computer-use": {
    title: "Computer Use",
    place: `${AGENT} > Permissions`,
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
    place: AGENT,
    about: "Extra folders that this agent can read and change.",
    words: "directories files access project folder workspace",
  },
  "agent.busy-message": {
    title: "While working",
    place: `${AGENT} > Advanced`,
    about:
      "What happens to a message from the user or another agent that arrives while the agent works: queue it or steer the work.",
    words: "queue steer interrupt busy",
  },
  "agent.browser-profile": {
    title: "Browser profile",
    place: `${AGENT} > Advanced`,
    about: "Which browser profile, with its sign-ins, this agent uses.",
    words: "browser cookies sign in logins profile chrome",
  },
  "agent.new-chat": {
    title: "New chat",
    place: `${AGENT} > Advanced`,
    about: "Start a new chat: the agent forgets this chat and keeps its setup.",
    words: "reset clear context forget conversation",
  },
  "agent.starts-new-chats": {
    title: "Agent starts new chats",
    place: `${AGENT} > Advanced`,
    about: "Let the agent start a new chat by itself when the context is full.",
    words: "context compaction reset",
  },
  "agent.plan-card": {
    title: "Show the plan before long tasks",
    place: `${AGENT} > Advanced`,
    about: "Before a long task, the agent shows its plan.",
    words: "plan card confirm before start",
  },
  "agent.auto-continue": {
    title: "Continue unfinished work",
    place: `${AGENT} > Advanced`,
    about:
      "After a reply, OpenBot checks if the request is done and can start the agent again. When off, the agent stops after its reply. It still continues after a lost connection.",
    words: "finish check second reply automatic continuation stop extra turns disable off",
  },
  "agent.compaction-size": {
    title: "Compact chats at",
    place: `${AGENT} > Advanced`,
    about:
      'The size at which the older turns of this agent\'s chats are summed up. A lower size uses fewer tokens. "Same as provider" uses the size in Server settings > Providers. Only for Claude, ChatGPT, OpenCode, Antigravity, Pi, Inception, DeepSeek and OpenRouter.',
    words: "context size token limit compaction threshold window usage cost long chat automatic",
  },
  "agent.builtin-memory": {
    title: "OpenBot memory",
    place: `${AGENT} > Advanced`,
    about:
      "Turn off OpenBot memory to use only a memory app that you connect, such as Mem0. The agent then does not read or save OpenBot memories. Saved memories stay.",
    words: "memory mem0 openviking provider external remember disable off",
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

function hits(term: string, words: readonly string[]): boolean {
  return words.some(
    (word) => word === term || (term.length > 3 && word.startsWith(term)) || (word.length > 3 && term.startsWith(word)),
  );
}

function score(queryTerms: readonly string[], entry: SettingLinkEntry, sentences: boolean) {
  const title = terms(entry.title);
  const words = terms(entry.words);
  const rest = sentences ? terms(`${entry.about} ${entry.details ?? ""} ${entry.place}`) : [];
  let total = 0;
  for (const term of queryTerms) {
    if (hits(term, title)) total += 3;
    else if (hits(term, words)) total += 2;
    else if (term.length > 2 && hits(term, rest)) total += 1;
  }
  return total;
}

function rank<T>(
  items: readonly T[],
  entry: (item: T) => SettingLinkEntry,
  queryTerms: readonly string[],
  limit: number,
  sentences: boolean,
) {
  if (queryTerms.length === 0) return [];
  return items
    .map((item) => ({ item, score: score(queryTerms, entry(item), sentences) }))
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
  "voice.turn-pause": asksAboutVoicePause,
};

const SETTING_LINK_RESULTS = 5;
const FILLER_WORDS = terms("an and as at by for from in is it its me my of on or own the to with");

export function searchSettingLinks(query: string): SettingLinkSummary[] {
  const queryTerms = terms(query);
  const ids = isUsagePageQuery(queryTerms)
    ? USAGE_SETTINGS
    : SETTING_LINK_IDS.filter((id) => LIMITED_SETTINGS[id]?.(queryTerms) ?? true);
  const namedTerms = queryTerms.filter((term) => !FILLER_WORDS.includes(term));
  const ranked = rank(ids, (id) => SETTING_LINKS[id], namedTerms, SETTING_LINK_RESULTS, true);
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
const MEMBERS_SECTION: NameKeys = {
  computer: "server.settings.membersTitle",
  phone: "mobile.server.settings.members",
};
const PERMISSIONS_SECTION: NameKeys = {
  computer: "server.settings.rolesTitle",
  phone: "mobile.server.route.roles",
};
const REMOTE_DESKTOP_SECTION: NameKeys = {
  computer: "server.settings.desktopTitle",
  phone: "mobile.app.route.remoteDesktop",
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
    title: "Remove server",
    section: GENERAL_SECTION,
    place: `${SERVER_LIST} > Remove server, or ${SERVER_SETTINGS} > General > Remove server. ${PHONE_SERVERS} > Remove server.`,
    about:
      "Only the owner. Removes the server from the account for all members and ends remote access, for example the server of an old computer that is not used now. It works also when that computer is off. Files and chats on that computer stay. To use it again: turn on Publish this server on that computer, or, when it has no OpenBot window, run `openbot mobile-connect` there. Other members need a new invitation. It does not show for a hosted server or for the server on this computer.",
    words: "delete forget rid replace unregister old previous",
  },
  {
    title: "Leave server",
    section: GENERAL_SECTION,
    place: `${SERVER_LIST} > Leave server, or ${SERVER_SETTINGS} > General > Leave server. ${PHONE_SERVERS} > Leave server.`,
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
    title: "Remote desktop",
    section: REMOTE_DESKTOP_SECTION,
    place: `To control a joined server's computer: in the desktop app, open a chat on that server, then the monitor button in the chat header (Open remote control). On the phone app: open the server menu (Open servers), then Control computer. To choose who can control a computer: on that computer, ${SERVER_SETTINGS} > Remote desktop > Who can control this computer. Not in the browser at openbot.run/app.`,
    about:
      "Shows the screen of the computer that runs a server, and the user controls it from another computer or the phone. OpenBot uses Sunshine for it, with no separate password. On the computer that runs the server, its owner chooses Who can control this computer (Only the owner, Owner and admins, or All members), can turn on Ask on this computer, and can Stop all remote control. The Remote desktop page shows for the server of this computer, and for a joined server only in the desktop app on a Mac, where it shows whether that computer is ready.",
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
    place: `On a computer: ${SERVER_SETTINGS} > Transfer.`,
    about:
      "Owners and admins move the agents, with their skills, routines, memories and files, to another computer: export a .zip file from the old server, then import it into the new server.",
    words: "move migrate migration copy new",
  },
  {
    title: "Import",
    section: IMPORT_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Import. On the phone app: the server's Server settings > Import agents.`,
    about:
      "Any member copies agents from another app into this server: Grok Bot (an export agent there makes a .zip file) or Hermes Agent (its folder or an exported .zip file). Owners and admins also see Another OpenBot computer, which opens Transfer. The user sees every item before anything changes.",
    words: "importing grok hermes bot bring",
    foundWithoutServerWord: ["import", "hermes"],
  },
  {
    title: "Usage",
    place:
      "Desktop app and web client: in the narrow bar on the left, select More > Usage, or select Usage directly if pinned. Phone app: open the server sidebar and select Usage. If hidden, use Edit sidebar to pin Usage.",
    about: "Shows token counts and estimated costs for the selected server, with a breakdown by agent.",
    words: USAGE_WORDS.join(" "),
    matchesQuery: (query) => isUsagePageQuery(query) || (query.includes("usage") && !asksAboutDataPrivacy(query)),
    shownBesideOthers: true,
  },
  {
    title: "Vault",
    section: VAULT_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Vault. The API keys filter shows the saved keys; the menu of a key has Copy API key and Copy variable name.`,
    about:
      "Only the owner or an admin. The saved logins, cards, contact info and API keys that agents use, also the keys that an agent saved with save_api_key. A Marketplace app does not read the Vault: to use a saved key in an app, copy it here, then open Marketplace, open the app, and paste it where the app asks for its key (Change key when the app is connected). A member asks the owner.",
    words: "vault api key keys token tokens secret secrets password passwords credential credentials",
    foundWithoutServerWord: ["vault", "api", "key", "keys", "token", "secret", "credential", "password"],
  },
  {
    title: "Google apps",
    section: GOOGLE_APPS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Google apps. On the phone app: the server's Server settings > Google apps.`,
    about:
      "Only the owner or an admin, and only on a server with OpenBot 0.88.0 or newer; a member asks the owner. The calls that agents make to Gmail, Google Calendar and Google Drive this month. Each server gets free calls each month; after them, calls use the server's OpenBot credits. When the server has no credits or reaches its monthly credit limit, these calls stop. Here the owner or admin changes the monthly credit limit, and on a computer also buys credits.",
    words: ["buy balance", ...GOOGLE_APP_WORDS, ...GOOGLE_APP_USE_WORDS].join(" "),
    matchesQuery: asksAboutGoogleAppUse,
    shownBesideOthers: true,
  },
  {
    title: "MCP access",
    section: MCP_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > MCP access. On the phone app: Server settings > MCP access. For an external app, select New connection. For another OpenBot server, look for Server links (Linked servers on the phone).`,
    about:
      "Only the owner or an admin can let an external app send tasks to OpenBot agents and read their replies. Choose only the agents and permissions the app needs. For an app on another computer or in the cloud, select On another computer or in the cloud (on the phone: Use the public HTTPS address for this key). The server must be signed in to OpenBot. Create the connection and copy the URL and API key into the app. The key is shown only once. To let OpenBot use an external app instead, go to Marketplace > Apps.",
    words: "incoming inbound connection endpoint external app apps api key keys scopes https origin link",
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
    place:
      "On a computer, in the OpenBot app (also in a browser at openbot.run/app): the Email page. It is in More (the button after the page buttons at the top of the narrow bar on the left) > Email, and in that bar when it is pinned. With no mailbox, an owner or an admin sees Connect an email account on that page; with a mailbox, the mailbox menu at the top of the Mailboxes column has Add account. When Email is not there, an owner or an admin turns on Server settings > General > Email first. The phone app has no Email page.",
    about:
      "Only an owner or an admin connects a mailbox; a member asks them. Every member of the server reads and sends from it, and agents use it with their email tools. It needs an email account with IMAP and SMTP. OpenBot finds the server settings of many providers; some providers, such as Gmail, need an app password (Make an app password). Outlook.com and Microsoft 365 take no password in OpenBot: Connect opens the Microsoft page, and the user signs in there.",
    words: "email emails mail mailbox mailboxes inbox inboxes imap smtp gmail outlook hotmail",
    foundWithoutServerWord: ["email", "mail", "mailbox", "inbox", "imap", "smtp", "gmail", "outlook", "hotmail"],
  },
  {
    title: "CRM",
    place: `On a computer (also in a browser at openbot.run/app): ${SERVER_SETTINGS} > Experimental > CRM turns it on. Then the CRM page is in More (the button after the page buttons at the top of the narrow bar on the left) > CRM, and in that bar when it is pinned. The phone app has no CRM page.`,
    about:
      "Only the owner or an admin turns on and opens the CRM; it is off by default. It keeps customers, plans and payments. To let an agent use it: CRM > Suggestions > the button with the number of agents > choose Suggest changes for the agent, or Edit customers to let it change customers without approval. The plug button (Connectors) copies customers and payments from Stripe.",
    words: "crm customer customers client clients lead leads experimental",
    foundWithoutServerWord: ["crm"],
  },
  {
    title: "Providers",
    section: PROVIDERS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Providers > the provider. On the phone app: Server settings > Providers.`,
    about: `Only the owner or an admin signs in a provider; a member asks the owner. OpenBot supports these providers: ${PROVIDER_NAMES}. Each agent uses one provider and model: choose them in the agent's settings, Agent model.`,
    words: ["provider providers supported available list sign signin login connect", ...PROVIDER_WORDS].join(" "),
    foundWithoutServerWord: ["provider", ...PROVIDER_WORDS],
  },
  {
    title: "Provider accounts",
    section: PROVIDERS_SECTION,
    place: `On a computer: ${SERVER_SETTINGS} > Providers > the provider, such as Claude or ChatGPT > Accounts > Add account, or Add account with API key. On the phone app: Server settings > Providers > the provider > Add account or Add account with API key; for some providers, the phone says to add the account on a computer.`,
    about:
      "Only the owner or an admin of the server. Add account signs in one more account of a provider, for example a second Claude or ChatGPT subscription. Add account with API key adds an account that uses an API key (Claude, Codex, Gemini). Each agent uses one account: choose it in the agent's settings. Pool accounts lets the agents of a provider share its accounts.",
    words: ["account accounts subscription pool", ...PROVIDER_WORDS].join(" "),
    answersProviderAccountQuestion: true,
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
    title: "Updates",
    section: UPDATES_SECTION,
    place: `For a joined server, on a computer (also in a browser at openbot.run/app): ${SERVER_SETTINGS} > Updates > Check for updates, then Update when idle. On the phone app: the server's Server settings > Updates, with the same buttons. In the desktop app on the computer that runs the server, use OpenBot Settings > Updates instead.`,
    about:
      "Updates OpenBot on the server that runs the agents. The app on the user's computer has its own version and its own updates, so after an app update the server can still be on an old version, without new features and models. An owner or an admin updates the server; a member can request an update when idle if the server allows it, or asks the owner. The restart disconnects the members for a short time. When a server cannot update itself, such as one in Docker, the page says what to do on its host.",
    words: UPDATE_WORDS.join(" "),
    matchesQuery: (query) =>
      query.some((term) => hits(term, UPDATE_WORDS)) &&
      query.some((term) => hits(term, SERVER_TERMS) || UPDATED_ON_SERVER_WORDS.includes(term)),
    shownBesideOthers: true,
  },
  {
    title: "Browser proxy",
    section: BROWSER_PROFILES_SECTION,
    place: `On a computer (also in a browser at openbot.run/app): ${SERVER_SETTINGS} > Browser profiles. Type a Profile name and select Add. Then, in the menu of that profile: Proxy > New proxy…, and type the address, such as http://127.0.0.1:8080 or socks5://user:password@host:1080. On the phone app: the server's Server settings > Browser profiles > Add profile, then open the profile > Proxy. Last, select that profile in the agent's settings > Advanced > Browser profile, or move the agent with set_browser_profile when the user asks.`,
    about:
      "Only the owner or an admin; a member asks them. The OpenBot browser opens the pages of that profile through the proxy, also when the proxy of the computer is off. The Shared profile and Only this agent cannot have a proxy of their own: they use the proxy settings of the computer that runs OpenBot. HTTPS_PROXY in the variables of a provider applies only to that provider and the commands of its agents, not to the browser. A new profile has no sign-ins, so the user signs in to sites again. 127.0.0.1 is the computer that runs OpenBot.",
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
    place: `In the OpenBot desktop app on the computer to share: open the server that runs the agent, then ${SERVER_SETTINGS} > General > Your computer > Share this computer with agents. The desktop app and that server must be version 0.90.0 or later. The web app at openbot.run/app and the phone app do not have it.`,
    about:
      "Each member, for their own computer. On: the agents of that server can use this computer for the member who turned it on (run commands, read and write files, open links, take screenshots, and Computer Use when it is ready), with Approval set to Ask each time or Full access. In Ask each time, the choice Allow this agent until you stop sharing stops the questions for that agent. To get the questions again, the user turns Share this computer with agents off and on again, or quits OpenBot on that computer and opens it again. This applies to all agents: no control does it for one agent. The server of this computer does not show it: its agents already run on this computer.",
    words: "sharing shared let allow use connected user approval ask always undo reset revoke",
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
      "Only the owner or an admin. On: only the user's “Message yourself” chat and the people that the user allowed reach the agents; unknown people get no reply and no code, and the waiting code requests are deleted. Off: each unknown person who writes gets a code (“This number answers only people that its owner allowed. Give the owner this code”), and the user approves them in Requests. To stop all replies of the number, also to allowed people: Pause on a computer, or turn off Answer messages on the phone app.",
    words:
      "code codes pairing pair unknown stranger strangers sender senders contact contacts reply replies answer automatic auto stop block ignore allow allowed people request requests private personal own",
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
    title: "Voice conversation",
    place:
      "On a computer: in an agent or channel chat or a thread, the voice button beside the microphone (Start voice conversation). In the web app, a new thread shows it after the first message. The voice bar has Mute the microphone, Interrupt, End voice conversation, and How you talk: the sound wave icon (Open microphone) or the hand icon (Push to talk). On the phone app: in a chat with an agent or a channel, with an empty message box, the voice button in place of Send (Start a voice conversation). When the phone has no voice yet, it opens Settings > Voice. The button shows only where voice is available.",
    about:
      'A continuous spoken conversation with the agent: OpenBot listens, the agent replies aloud, then OpenBot listens again, with no dictation for each message. To end it hands-free, the user says only a goodbye, such as "bye", "hang up" or "that\'s all, thanks"; thanks alone does not end it, and work that the agent does continues. It uses the voices of Settings > Voice. GPT live voice, an OpenAI voice with a ChatGPT sign-in, is optional, not required.',
    words:
      "talk talking speak spoken live realtime continuous handsfree hands call microphone listen hang hangup goodbye bye end",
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
    title: "Skill picker",
    place:
      "On a computer: type $ in the message box to choose a skill, or use Add to prompt (+) > Use a skill. On the phone app: type $ in the message box, or use Use skill or app.",
    about:
      "$ picks one of the agent's skills for the message. The $ cannot be changed to / or to another character: no setting for it exists. Typing / does not open this list: most text that starts with / goes to the agent's provider, and the provider decides what it does.",
    words: "skill prefix invoke invocation dollar slash",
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
      "Only on the iPhone app with iOS 26 or later, in the personal settings, not in Server settings: open the server menu (Open servers) and tap the user's name at the bottom to open Settings, then Widgets and shortcuts > Shortcuts. When Settings has no Widgets and shortcuts row, Shortcuts is directly in Settings. Then tap the agent picture at the top (or None) to choose the agent that the shortcuts use. On an older iOS and on Android, the phone app has no Shortcuts row.",
    about:
      "The OpenBot actions of the Apple Shortcuts app, Siri and the Action Button: Send Message sends a message without opening the app, Talk to Agent starts a voice conversation, and Open Agent opens the chat. They use the agent chosen in the Shortcuts row, and so does the Ask your agent widget. iPhone can show these names in the language of the phone.",
    words: "shortcut shortcuts siri",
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

function rankPlaces(entries: readonly SettingLinkEntry[], queryTerms: readonly string[], limit: number): ServerPlace[] {
  return rank(entries, (entry) => entry, queryTerms, limit, false).map(({ title, place, about }) => ({
    title,
    place,
    about,
  }));
}

function searchFilteredPlaces(entries: readonly FilteredPlaceEntry[], query: string, limit: number): ServerPlace[] {
  const queryTerms = terms(query);
  const places = entries.filter(({ matchesQuery }) => !matchesQuery || matchesQuery(queryTerms));
  return rankPlaces(places, queryTerms, limit);
}

export function searchPhonePlaces(query: string): ServerPlace[] {
  return searchFilteredPlaces(PHONE_PLACES, query, 2);
}

export function searchChatPlaces(query: string): ServerPlace[] {
  return searchFilteredPlaces(CHAT_PLACES, query, 1);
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
  return rankPlaces(places, scored, places.length).filter(({ title }) => besideOthers.has(title) || ++others <= 2);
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
