import assert from "node:assert/strict";
import {
  DEFAULT_GLIDE_PREFERENCES,
  DEFAULT_SPEECH_SETTINGS,
  DEFAULT_VOICE_SETTINGS,
  type GlideInput,
  SCREEN_ASSISTANT_QUEUE_LIMIT,
  type ScreenAskModeChange,
  type ScreenAssistantView,
  type SpeechModelId,
  type SpeechModelStatus,
} from "@openbot/contracts/ipc";
import { connectChannelE2e, writeReport } from "./channel-e2e-support";
import { openTestFrame, removeTestFrame } from "./glide-panel-e2e-support";

type EventKind = "start" | "end" | "cancel" | "recorded" | "transcribe" | "say" | "stop" | "close";

interface VoiceEvent {
  kind: EventKind;
  at: number;
  id?: number;
  text?: string;
}

interface GlideVoice {
  events: VoiceEvent[];
  ready: () => boolean;
  tracks: () => number;
  speak: (resume: boolean) => number;
  talk: () => number;
  hush: () => void;
  release: (text: string | null) => void;
  submission: () => string | undefined;
  respond: (queued: number | null) => void;
  reopen: (input?: GlideInput, screen?: boolean) => void;
  sharing: () => boolean;
  forget: () => void;
  dismiss: () => void;
  work: (title: string) => void;
  reply: (text: string) => void;
  readReplies: (phase: "ready" | "missing", modelId: SpeechModelId) => void;
  spoken: () => { text: string; language: string | null }[];
  ask: (text: string) => void;
  blocked: () => number;
  hold: (held: boolean) => void;
  saved: () => string | undefined;
  checkSlowly: () => void;
  endCheck: (phase: "ready" | "error") => void;
  dispose: () => Promise<void>;
}

declare global {
  interface Window {
    glideVoice: GlideVoice;
  }
}

const name = "screen-assistant-voice";
const client = await connectChannelE2e(name);
const { page } = client;
const surface = {
  name: "glide-voice-test",
  url: new URL("/glide-voice-test?surface=screen-ask", page.url()).href,
};
const failures: string[] = [];
const checks: string[] = [];
let passed = false;
let events: VoiceEvent[] = [];
page.on("pageerror", (error) => failures.push(error.name));
try {
  const frame = await openTestFrame(page, { ...surface, width: 336, height: 81 });
  await frame.evaluate(
    async ({ voiceSettings, speechSettings, preferences }) => {
      let welcomed = true;
      const readStorage = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (key === "openbot:glide-welcome") return welcomed ? "seen" : null;
        if (key === "openbot:glide-talk-key") return JSON.stringify({ code: "KeyG" });
        if (key === "openbot:glide-preferences")
          return JSON.stringify({
            input: "invalid",
            screen: false,
            model: "gpt 6",
            replyColor: "invalid",
            speakReplies,
          });
        return readStorage.call(this, key);
      };
      let saved: string | undefined;
      let speakReplies = false;
      let speechModel: SpeechModelStatus = { modelId: "supertonic-3", phase: "ready", progress: null, message: null };
      const spoken: { text: string; language: string | null }[] = [];
      let revision = 0;
      const writeStorage = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "openbot:glide-welcome") welcomed = value === "seen";
        else if (key === "openbot:glide-preferences") saved = value;
        else writeStorage.call(this, key, value);
      };
      const api = window.parent.openbot;
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      const floor = 0.0004;
      const toneLevel = 1_000;
      gain.gain.value = floor;
      tone.connect(gain);
      tone.start();
      const streams: MediaStream[] = [];
      const events: VoiceEvent[] = [];
      const pending: ReturnType<typeof Promise.withResolvers<string>>[] = [];
      const stamp = (kind: EventKind, id?: number, text?: string) => {
        events.push({
          kind,
          at: Math.round(performance.now()),
          ...(id !== undefined ? { id } : {}),
          ...(text ? { text } : {}),
        });
      };
      let blocked = 0;
      const unexpected = async () => {
        blocked++;
        throw new Error("Unexpected screen, speech service or agent request.");
      };
      let calibrated = false;
      let remaining = 0;
      let resume = false;
      const pulse = () => {
        remaining = 4;
        gain.gain.value = 0.18;
      };
      const read = AnalyserNode.prototype.getFloatTimeDomainData;
      AnalyserNode.prototype.getFloatTimeDomainData = function (samples) {
        read.call(this, samples);
        const loud = samples.some((sample) => Math.abs(sample) > 0.02);
        if (!loud && samples.some((sample) => Math.abs(sample) > 0.0001)) calibrated = true;
        if (loud && remaining && --remaining === 0) gain.gain.value = floor;
      };
      navigator.mediaDevices.getUserMedia = async () => {
        await audio.resume();
        calibrated = false;
        gain.gain.value = floor;
        const output = audio.createMediaStreamDestination();
        gain.connect(output);
        streams.push(output.stream);
        return output.stream;
      };
      window.MediaRecorder = class extends MediaRecorder {
        override stop() {
          super.stop();
          stamp("recorded");
        }
      };
      const tracks = () =>
        streams.flatMap((stream) => stream.getTracks()).filter((track) => track.readyState === "live");
      let submitted: { text: string; receipt: ReturnType<typeof Promise.withResolvers<void>> } | undefined;
      let notify: ((view: ScreenAssistantView) => void) | undefined;
      let modeChange: ((change: ScreenAskModeChange) => void) | undefined;
      let closeId = 0;
      let slowCheck: ReturnType<typeof Promise.withResolvers<"ready" | "error">> | undefined;
      let sharing = false;
      const dismiss = () => modeChange?.({ mode: "closing", id: ++closeId });
      const publish = (view: Partial<ScreenAssistantView>) =>
        notify?.({
          busy: false,
          queued: 0,
          title: "",
          confirmation: null,
          error: null,
          marks: [],
          model: "",
          reply: null,
          ...view,
        });
      window.glideVoice = {
        events,
        tracks: () => tracks().length,
        ready: () => calibrated && tracks().length === 1,
        speak: (continuation) => {
          resume = continuation;
          pulse();
          return events.length;
        },
        talk: () => {
          remaining = Number.POSITIVE_INFINITY;
          gain.gain.value = 0.18;
          return events.length;
        },
        hush: () => {
          remaining = 0;
          gain.gain.value = floor;
        },
        release: (text) => {
          const request = pending.shift();
          if (!request) throw new Error("No pending transcription.");
          if (text === null) request.reject(new Error("Fixture transcription failure."));
          else request.resolve(text);
        },
        submission: () => submitted?.text,
        respond: (queued) => {
          if (!submitted) throw new Error("Missing submission.");
          const { receipt } = submitted;
          submitted = undefined;
          if (queued === null) receipt.reject(new Error("Fixture delivery failure."));
          else {
            publish({ busy: true, queued });
            receipt.resolve();
          }
        },
        blocked: () => blocked,
        hold: (held) => modeChange?.({ mode: "talk", held }),
        saved: () => saved,
        checkSlowly: () => {
          slowCheck = Promise.withResolvers<"ready" | "error">();
        },
        endCheck: (phase) => slowCheck?.resolve(phase),
        dismiss,
        work: (title) => publish({ busy: !!title, title }),
        reply: (text) => publish({ reply: { text, color: null, size: 24, revision: ++revision } }),
        readReplies: (phase, modelId) => {
          speechModel = { ...speechModel, phase, modelId };
          speakReplies = true;
          window.dispatchEvent(new StorageEvent("storage", { key: "openbot:glide-preferences" }));
        },
        spoken: () => spoken,
        ask: (text) => publish({ confirmation: { requestId: crypto.randomUUID(), text } }),
        sharing: () => sharing,
        forget: () => {
          welcomed = false;
        },
        reopen: (input, screen = false) => {
          sharing = false;
          window.frameElement?.setAttribute("height", "81");
          const start = { ...workspace, glide: { ...workspace.glide, screen, ...(input && { input }) } };
          modeChange?.({ mode: "quick", workspace: start, topInset: 33 });
        },
        dispose: async () => {
          submitted?.receipt.resolve();
          for (const request of pending) request.resolve("");
          for (const track of tracks()) track.stop();
          await audio.close();
        },
      };
      const workspace = {
        serverId: "local",
        serverName: "Fixture",
        modeShortcut: { ctrl: true, alt: true, shift: false, meta: false, code: "Space" } as const,
        glide: { ...preferences, input: "muted" as const, screen: true },
      };
      const model = { modelId: "parakeet-tdt-0.6b-v3", phase: "ready", progress: null, message: null } as const;
      window.openbot = {
        ...api,
        agent: { ...api.agent, sendMessage: unexpected, importAttachmentData: unexpected },
        voice: {
          ...api.voice,
          getServer: async () => null,
          getSettings: async () => ({ ...voiceSettings, modelId: model.modelId, saved: true }),
          getSpeechSettings: async () => ({ ...speechSettings, smartTurn: true }),
          getModelStatuses: () => new Promise<never>(() => undefined),
          prepareModel: async () => {
            document.documentElement.dataset.modelWakes = String(events.filter(({ kind }) => kind === "start").length);
            if (!slowCheck) return model;
            const phase = await slowCheck.promise;
            slowCheck = undefined;
            return phase === "ready" ? model : { ...model, phase, message: "Fixture model failure." };
          },
          onModelStatus: () => () => {},
          onSpeechModelStatus: () => () => {},
          getSpeechModelStatus: async () => speechModel,
          speak: async ({ text, language }) => {
            spoken.push({ text, language });
            if (speechModel.phase !== "ready") throw new Error("OpenBot could not read the reply aloud.");
            return { pcm: new Uint8Array(4800), sampleRate: 24_000 };
          },
          predictTurnEnd: async () => 1,
          detectSpeech: async (pcm) =>
            new Int16Array(pcm.slice().buffer).some((sample) => Math.abs(sample) > toneLevel),
          prepareAgent: unexpected,
          keepRecording: unexpected,
          startStream: unexpected,
          transcribe: async ({ audio }) => {
            if (audio.length <= 44 || new TextDecoder().decode(audio.subarray(0, 4)) !== "RIFF") return unexpected();
            const request = Promise.withResolvers<string>();
            pending.push(request);
            stamp("transcribe");
            return { text: await request.promise };
          },
        },
        screenAsk: {
          ...api.screenAsk,
          takeSnapshot: async () => ({ mode: "quick", workspace, topInset: 33 }),
          ready: async () => undefined,
          onModeChange: (listener) => {
            modeChange = listener;
            return () => {
              modeChange = undefined;
            };
          },
          dismissMode: async () => {
            if (tracks().length) return unexpected();
            dismiss();
          },
          modeClosed: async (id) => {
            if (id !== closeId || tracks().length) return unexpected();
            stamp("close", id);
          },
          onReplies: () => () => {},
          onAssistantView: (listener) => {
            notify = listener;
            return () => {
              notify = undefined;
            };
          },
          setIncludeScreen: async (enabled) => {
            sharing = enabled;
            return enabled;
          },
          setCompact: async (size) => {
            const height = size === "typing" ? 125 : size === "typing-expanded" ? 257 : size ? 81 : 213;
            window.frameElement?.setAttribute("height", String(height));
          },
          captureSession: unexpected,
          assistantCommand: async (command) => {
            if (command.kind === "prepare") return;
            if (command.kind === "speech") {
              stamp(command.phase, command.utteranceId);
              if (resume && command.phase === "end") {
                resume = false;
                pulse();
              }
            } else if (command.kind === "say" && command.voice) stamp("say", command.utteranceId, command.text);
            else if (command.kind === "say" && !submitted) {
              const receipt = Promise.withResolvers<void>();
              submitted = { text: command.text, receipt };
              await receipt.promise;
            } else if (command.kind === "clearQueue") publish({ busy: true });
            else return unexpected();
          },
          stopControl: async () => {
            stamp("stop");
            publish({});
          },
        },
      };
      const entry = "/src/helper.tsx";
      await import(entry);
    },
    {
      voiceSettings: DEFAULT_VOICE_SETTINGS,
      speechSettings: DEFAULT_SPEECH_SETTINGS,
      preferences: DEFAULT_GLIDE_PREFERENCES,
    },
  );
  const saved = await frame.evaluate(async () => {
    const preference = "/src/features/screen-ask/glide-preference.ts";
    return (await import(preference)).glidePreferences();
  });
  assert.deepEqual(saved, { ...DEFAULT_GLIDE_PREFERENCES, input: "muted", screen: false });
  checks.push("An old agent choice or an invalid color cannot turn on a muted microphone or screen access.");
  const read = async () => {
    events = await frame.evaluate(() => window.glideVoice.events);
    return events;
  };
  const wait = async (kind: EventKind, offset: number) => {
    const kinds: EventKind[] = kind === "transcribe" ? ["recorded", kind] : [kind];
    await frame.waitForFunction(
      ({ kinds, offset }) => {
        const heard = window.glideVoice.events.slice(offset);
        return kinds.every((kind) => heard.some((event) => event.kind === kind));
      },
      { kinds, offset },
      { timeout: 8000 },
    );
    return (await read()).slice(offset);
  };
  const kindsOf = (rows: VoiceEvent[]) => rows.map(({ kind }) => kind);
  const besidesRecorded = (rows: VoiceEvent[]) => kindsOf(rows).filter((kind) => kind !== "recorded");
  const ids = (rows: VoiceEvent[], kind: EventKind) =>
    rows.filter((event) => event.kind === kind).map((event) => event.id);
  const texts = (rows: VoiceEvent[]) => rows.filter((event) => event.kind === "say").map((event) => event.text);
  const ready = () => frame.waitForFunction(() => window.glideVoice.ready(), undefined, { timeout: 8000 });
  const speak = (resume = false) => frame.evaluate((resume) => window.glideVoice.speak(resume), resume);
  const release = (text: string | null) => frame.evaluate((text) => window.glideVoice.release(text), text);
  const work = (title: string) => frame.evaluate((title) => window.glideVoice.work(title), title);
  const reopen = (input?: GlideInput, screen = false) =>
    frame.evaluate(({ input, screen }) => window.glideVoice.reopen(input, screen), { input, screen });
  const tracks = () => frame.evaluate(() => window.glideVoice.tracks());
  const sharing = () => frame.evaluate(() => window.glideVoice.sharing());
  const savedPreferences = () => frame.evaluate(() => window.glideVoice.saved() ?? "");
  const blur = () => frame.evaluate(() => window.dispatchEvent(new Event("blur")));
  const quiet = () => frame.waitForFunction(() => window.glideVoice.tracks() === 0, undefined, { timeout: 2000 });
  const untilSharing = () => frame.waitForFunction(() => window.glideVoice.sharing(), undefined, { timeout: 3000 });
  const transcribing = async () => {
    const offset = await speak();
    await wait("transcribe", offset);
    return offset;
  };
  const utter = async (text: string | null, outcome: EventKind) => {
    const offset = await transcribing();
    await release(text);
    return wait(outcome, offset);
  };
  const button = (name: string) => frame.getByRole("button", { name, exact: true });
  const mute = button("Mute the microphone");
  const open = frame.getByRole("button", { name: "Open microphone" });
  const stop = button("Stop");
  const closeButton = button("Close Glide");
  const push = frame.getByRole("tab", { name: "Push to talk" });
  const status = frame.getByRole("status");
  const toolbar = frame.getByRole("region", { name: "Glide" });
  const bubble = frame.locator(".screen-assistant-input");
  const entry = frame.getByRole("textbox");
  const shows = (part: "words" | "wave") =>
    frame.waitForFunction(
      (part) => {
        const row = document.querySelector(".screen-assistant-talk-row");
        const wave = document.querySelector(".screen-assistant-listening");
        if (!row || !wave) return false;
        const [visible, hidden] = part === "words" ? [row, wave] : [wave, row];
        return getComputedStyle(visible).opacity === "1" && getComputedStyle(hidden).opacity === "0";
      },
      part,
      { timeout: 3000 },
    );
  const compact = (small: boolean) =>
    frame.waitForFunction(
      (small) => {
        const bar = document.querySelector(".screen-assistant-bar");
        const full = bar?.parentElement?.clientWidth;
        return !!bar && !!full && (small ? bar.clientWidth < full - 40 : bar.clientWidth === full);
      },
      small,
      { timeout: 3000 },
    );
  const close = async () => {
    await closeButton.click();
    await quiet();
    await toolbar.waitFor({ state: "detached", timeout: 2000 });
  };

  await open.click();
  await ready();
  const first = await speak(true);
  const paused = await wait("transcribe", first);
  assert.deepEqual(besidesRecorded(paused), ["start", "end", "end", "transcribe"]);
  const firstId = paused[0]?.id;
  assert.ok(firstId && paused[1]?.id === firstId && paused[2]?.id === firstId);
  checks.push("A pause and resumed speech update the same ID before transcription.");
  const queued = await wait("transcribe", await speak());
  await frame.waitForFunction(() => document.documentElement.dataset.modelWakes === "1");
  checks.push("The start of speech wakes the local dictation model before the transcription.");
  assert.deepEqual(besidesRecorded(queued), ["start", "end", "transcribe"]);
  const secondId = queued[0]?.id;
  assert.ok(secondId && secondId > firstId && queued[1]?.id === secondId);
  await release("Circle here.");
  await release("Actually, point here.");
  await frame.waitForFunction(() => window.glideVoice.events.filter((event) => event.kind === "say").length === 2);
  await read();
  assert.deepEqual(ids(events, "say"), [firstId, secondId]);
  assert.deepEqual(texts(events), ["Circle here.", "Actually, point here."]);
  checks.push("A queued correction keeps its own ID and is transcribed while the first transcription is pending.");
  for (const text of ["", "Um.", null]) {
    const cancelled = await utter(text, "cancel");
    assert.equal(cancelled[0]?.id, cancelled.at(-1)?.id);
  }
  checks.push("Silence, ignored filler and transcription errors cancel the pending ID.");

  const blocked = await transcribing();
  await transcribing();
  const end = frame.getByRole("button", { name: /^(?:Stop|Close Glide)$/ });
  assert.equal(await end.count(), 1);
  await shows("wave");
  assert.equal(await status.innerText(), "Transcribing voice prompt");
  checks.push("The wave stays on during transcription. The status text is for screen readers only.");
  await stop.dblclick();
  const stopped = await wait("stop", blocked);
  await closeButton.waitFor();
  assert.equal(await end.count(), 1);
  assert.deepEqual(ids(stopped, "cancel"), ids(stopped, "start"));
  await release("Discard after Stop.");
  await release("Discard the queued words.");
  await ready();
  checks.push("One button stops the work and then changes to Close. A double-click on Stop does not close Glide.");
  checks.push("Stop cancels the active and queued IDs before releasing a late transcript.");

  const muted = await transcribing();
  await mute.click();
  await wait("cancel", muted);
  await release("Discard after mute.");
  await quiet();
  await status.waitFor();
  await compact(false);
  assert.ok(
    await toolbar.evaluate((bar) => {
      const { top, bottom } = bar.getBoundingClientRect();
      return top >= 33 && bottom <= innerHeight;
    }),
  );
  const mutedLabel = open.locator(".screen-assistant-status");
  assert.ok(await mutedLabel.evaluate((label) => label.clientWidth > 0 && label.scrollWidth === label.clientWidth));
  assert.equal(await open.locator("kbd").count(), 3);
  checks.push("The compact toolbar fits below the menu bar and shows the full muted status and the Glide shortcut.");
  const modesOff = () => push.evaluate((tab) => tab.closest("[inert]") !== null);
  const leavePill = () => frame.locator("body").hover({ position: { x: 2, y: 80 } });
  await open.click();
  await ready();
  await leavePill();
  await compact(true);
  await shows("wave");
  assert.equal(await modesOff(), true);
  await mute.click();
  await compact(false);
  assert.equal(await modesOff(), false);
  await open.click();
  await ready();
  await leavePill();
  checks.push(
    "While Glide listens, the pill shows only the microphone, a short wave and Close. Mute opens the full toolbar.",
  );
  await work("Checking the screen");
  await shows("words");
  await compact(true);
  assert.equal(await stop.count(), 1);
  await work("Drawing");
  await status.getByText("Drawing", { exact: true }).waitFor();
  await work("A step title that is much too long for the small Glide pill here");
  await frame.locator(".screen-assistant-bar[data-cut]").waitFor();
  await work("Checking the screen");
  await compact(true);
  checks.push("During the work, the pill shrinks to the step title and Stop, and follows each new title.");
  const barge = await frame.evaluate(() => window.glideVoice.talk());
  await shows("wave");
  await compact(true);
  await frame.evaluate(() => window.glideVoice.hush());
  await wait("transcribe", barge);
  await release("");
  await wait("cancel", barge);
  await shows("words");
  await work("");
  await shows("wave");
  await compact(true);
  checks.push("New speech during the work shows the wave in the small pill. After the work, the short wave returns.");

  await frame.evaluate(() => window.glideVoice.ask("Send the draft to Alex."));
  const voiceHint = frame.getByText("Say “Yes” or “No”", { exact: true });
  await voiceHint.waitFor();
  await ready();
  await compact(false);
  const answered = await utter("Yes, go ahead.", "say");
  assert.deepEqual(texts(answered), ["Yes, go ahead."]);
  const approvalId = ids(answered, "say")[0];
  assert.ok(approvalId);
  await work("");
  await voiceHint.waitFor({ state: "detached" });
  checks.push("A confirmation says that the user can answer by voice and keeps the microphone open for the answer.");
  await utter("Stop.", "stop");
  checks.push("Mute discards the old command and the next spoken Stop works.");
  const closing = await speak();
  await wait("start", closing);
  await closeButton.click();
  await wait("close", closing);
  await frame.locator(".screen-assistant").waitFor({ state: "detached" });
  await quiet();
  checks.push("Close stops the microphone before the animation and removes the controls at the end.");
  const starts = ids(events, "start");
  assert.deepEqual(
    starts,
    [...new Set(starts)].sort((a, b) => Number(a) - Number(b)),
  );
  const said: (number | undefined)[] = [firstId, secondId, approvalId];
  assert.deepEqual(ids(events, "say"), said);
  assert.deepEqual(ids(events, "cancel").sort(), starts.filter((id) => !said.includes(id)).sort());
  checks.push("Each remaining ID is cancelled once. No screen data or provider requests are used.");

  await reopen();
  await open.click();
  await ready();
  const interrupted = await frame.evaluate(async () => {
    window.glideVoice.dismiss();
    await new Promise(requestAnimationFrame);
    const tracks = window.glideVoice.tracks();
    const reversing = !!document.querySelector(".screen-assistant[inert]");
    window.glideVoice.reopen();
    return { tracks, reversing };
  });
  assert.equal(interrupted.tracks, 0);
  await open.waitFor();
  assert.equal(await sharing(), false);
  await open.click();
  await ready();
  await utter("Close Glide.", "close");
  await toolbar.waitFor({ state: "detached" });
  assert.deepEqual(ids(events, "close"), interrupted.reversing ? [1, 3] : [1, 2, 3]);
  checks.push("Reopen during close starts a fresh session. Screen access and the microphone stay off.");
  checks.push("The voice command closes the new session. The earlier close cannot hide it.");

  const pad = button("Hold to talk");
  const key = (down: boolean, code = "KeyG") =>
    frame.evaluate(
      ({ down, code }) => {
        const event = new KeyboardEvent(down ? "keydown" : "keyup", {
          code,
          key: code.slice(-1).toLowerCase(),
          bubbles: true,
          cancelable: true,
        });
        return (document.activeElement ?? document.body).dispatchEvent(event);
      },
      { down, code },
    );
  const shortcut = (down: boolean) => frame.evaluate((held) => window.glideVoice.hold(held), down);
  const spokenFor = (offset: number, duration: number) =>
    frame.waitForFunction(
      ({ offset, duration }) => {
        const start = window.glideVoice.events.slice(offset).find((event) => event.kind === "start");
        return start !== undefined && performance.now() - start.at > duration;
      },
      { offset, duration },
      { timeout: 4000 },
    );
  const speakWhileHeld = async () => {
    await ready();
    const offset = await speak();
    await wait("start", offset);
    await spokenFor(offset, 330);
    return offset;
  };
  const hold = async () => {
    assert.equal(await key(true), false);
    return speakWhileHeld();
  };
  const unsent = async (offset: number) => assert.ok(!kindsOf((await read()).slice(offset)).includes("transcribe"));

  await reopen("push", true);
  await untilSharing();
  await pad.waitFor({ timeout: 4000 });
  await quiet();
  assert.equal(await push.getAttribute("aria-selected"), "true");
  assert.equal(await pad.getAttribute("aria-keyshortcuts"), "G");
  assert.equal(await toolbar.locator(".agent-avatar").count(), 0);
  const short = (await read()).length;
  await key(true);
  await key(false);
  await quiet();
  assert.equal(await key(true, "KeyV"), true);
  await key(false, "KeyV");
  await quiet();
  await unsent(short);
  checks.push("Glide starts in push-to-talk mode without an agent. A short press and another key send nothing.");
  await pad.hover();
  await page.mouse.down();
  let pointer: number;
  try {
    pointer = await speakWhileHeld();
    await key(true);
    await key(false);
    assert.equal(await tracks(), 1);
    await page.mouse.move(1, 1);
  } finally {
    await page.mouse.up();
  }
  await quiet();
  await wait("transcribe", pointer);
  await release("Pointer request.");
  assert.deepEqual(kindsOf(await wait("say", pointer)), ["start", "end", "recorded", "transcribe", "say"]);
  checks.push("The hold button keeps recording across a shortcut press. Releasing outside it sends one request.");
  const held = await hold();
  assert.deepEqual(kindsOf((await read()).slice(held)), ["start"]);
  await key(false);
  await quiet();
  assert.deepEqual(kindsOf(await wait("transcribe", held)), ["start", "end", "recorded", "transcribe"]);
  const again = await hold();
  await key(false);
  await quiet();
  await release("First key request.");
  await wait("transcribe", again);
  await release("Second key request.");
  await frame.waitForFunction(
    () => window.glideVoice.events.some((event) => event.text === "Second key request."),
    undefined,
    { timeout: 3000 },
  );
  assert.deepEqual(texts((await read()).slice(held)), ["First key request.", "Second key request."]);
  checks.push(
    "Each release stops the microphone immediately. Two holds send two requests in order during transcription.",
  );
  const cancelled = await hold();
  await blur();
  await quiet();
  await key(false);
  await wait("cancel", cancelled);
  await unsent(cancelled);
  checks.push("Loss of focus stops the microphone and discards the held request.");
  const tap = (await read()).length;
  await shortcut(true);
  await shortcut(false);
  await quiet();
  await unsent(tap);
  await shortcut(true);
  const unheard = await speakWhileHeld();
  await blur();
  assert.equal(await tracks(), 1);
  await shortcut(false);
  await quiet();
  await wait("transcribe", unheard);
  await release("");
  await toolbar.locator(".screen-assistant-title", { hasText: "No speech was recorded." }).waitFor({ timeout: 3000 });
  assert.equal(await toolbar.getByRole("alert").count(), 0);
  await shows("words");
  await close();
  await frame.evaluate(() => {
    window.glideVoice.reopen("push", true);
    window.glideVoice.hold(true);
  });
  await untilSharing();
  const opened = await speakWhileHeld();
  await shortcut(false);
  await quiet();
  await wait("transcribe", opened);
  await release("Request from another app.");
  assert.deepEqual(texts(await wait("say", opened)), ["Request from another app."]);
  checks.push(
    "The held Glide shortcut opens Glide and records until its release, also without focus. A recording without words shows a short note.",
  );
  await close();

  const folded = async () => {
    await bubble.waitFor({ state: "hidden", timeout: 4000 });
    await frame.waitForFunction(() => window.innerHeight === 81, undefined, { timeout: 2000 });
  };
  await reopen("open");
  await ready();
  await compact(true);
  await mute.hover();
  await push.click();
  await quiet();
  assert.equal(await push.getAttribute("aria-selected"), "true");
  assert.match(await savedPreferences(), /"input":"push"/);
  await frame.getByRole("tab", { name: "Open microphone" }).click();
  await ready();
  assert.match(await savedPreferences(), /"input":"open"/);
  await leavePill();
  checks.push("The pointer on the wave shows the two microphone modes. Glide saves the selected mode.");
  assert.equal(await button("Type a request").count(), 0);
  assert.equal(await frame.getByRole("button", { name: /screen control$/ }).count(), 0);
  assert.equal(await bubble.isVisible(), false);
  assert.equal(await sharing(), false);
  const privateVoice = await utter("Text only.", "say");
  assert.deepEqual(besidesRecorded(privateVoice), ["transcribe", "say"]);
  assert.equal(privateVoice.at(-1)?.id, undefined);
  await close();
  checks.push("With screen access off in Settings, speech sends no pointer events or ID.");
  await reopen("open", true);
  await untilSharing();
  await ready();
  checks.push(
    "Glide starts screen access and the microphone from the saved settings. The panel has no screen control button.",
  );
  const talking = await frame.evaluate(() => window.glideVoice.talk());
  await spokenFor(talking, 1500);
  assert.equal(await bubble.isVisible(), false);
  await unsent(talking);
  await frame.evaluate(() => window.glideVoice.hush());
  await wait("transcribe", talking);
  await release("Draw a red box around Save.");
  const sent = await wait("say", talking);
  assert.deepEqual(texts(sent), ["Draw a red box around Save."]);
  assert.equal(kindsOf(sent).filter((kind) => kind === "transcribe").length, 1);
  await folded();
  await close();
  checks.push("Speech sends one final request. The panel does not show the words or read partial speech.");

  const focused = () => entry.evaluate((box) => document.activeElement === box);
  const submit = async (text: string) => {
    await entry.fill(text);
    await entry.press("Enter");
    await frame.waitForFunction((value) => window.glideVoice.submission() === value, text, { timeout: 3000 });
  };
  const respond = (queued: number | null) => frame.evaluate((queued) => window.glideVoice.respond(queued), queued);
  await reopen("type");
  await entry.waitFor({ timeout: 3000 });
  assert.ok(await focused());
  await quiet();
  assert.equal(await key(true), true);
  await key(false);
  assert.equal(await entry.inputValue(), "");
  await submit("Keep my draft.");
  await stop.waitFor({ timeout: 3000 });
  await respond(null);
  await frame.getByRole("alert").waitFor();
  await stop.waitFor({ state: "detached" });
  assert.equal(await entry.inputValue(), "Keep my draft.");
  await submit("Please draw a diagram.");
  await entry.fill("The next request.");
  await respond(0);
  await button("Queue request").waitFor();
  assert.equal(await entry.inputValue(), "The next request.");
  await submit("The next request.");
  await respond(SCREEN_ASSISTANT_QUEUE_LIMIT);
  await stop.waitFor();
  await compact(false);
  assert.equal(await frame.locator(".screen-assistant[data-folded]").count(), 0);
  checks.push("In typing mode, the toolbar keeps its full width during the work.");
  await entry.fill("Do not send this.");
  await entry.press("Escape");
  await stop.waitFor({ state: "detached" });
  assert.equal(await entry.inputValue(), "Do not send this.");
  assert.ok(await focused());
  await quiet();
  checks.push("Typing at startup focuses the text field and keeps the microphone off.");
  checks.push("Stop is available before delivery. A rejected request, a queued request and Escape preserve drafts.");
  await entry.press("Escape");
  await toolbar.waitFor({ state: "detached", timeout: 2000 });
  await reopen("type");
  await entry.waitFor({ timeout: 3000 });
  assert.equal(await entry.inputValue(), "");
  checks.push("Escape closes Glide when it is idle. The next session starts with an empty text field.");
  await open.click();
  await ready();
  await folded();
  await utter("Spoken after typing.", "say");
  await folded();
  await mute.click();
  await push.click();
  await quiet();
  await close();
  checks.push("The microphone button changes from typing to voice. Mute then shows the choice of push to talk.");

  await frame.evaluate(() => window.glideVoice.checkSlowly());
  await reopen("open");
  await ready();
  await utter("Spoken during the model check.", "say");
  checks.push("Glide listens and sends speech while the check of the speech model is not complete.");
  await frame.evaluate(() => window.glideVoice.endCheck("error"));
  await quiet();
  await close();
  await reopen("open");
  await ready();
  await close();
  checks.push("A failed check turns off the microphone. The next session listens again.");
  const start = button("Start Glide");
  const idle = async () => {
    assert.equal(await tracks(), 0);
    assert.equal(await sharing(), false);
  };
  await frame.evaluate(() => window.glideVoice.forget());
  await reopen("open", true);
  await start.waitFor({ timeout: 3000 });
  assert.equal(await status.innerText(), "Glide");
  await shortcut(true);
  await shortcut(false);
  await idle();
  await start.press("Escape");
  await toolbar.waitFor({ state: "detached", timeout: 2000 });
  await reopen("open", true);
  await start.waitFor({ timeout: 3000 });
  await idle();
  await start.click();
  await ready();
  assert.equal(await sharing(), true);
  await start.waitFor({ state: "detached" });
  await close();
  await reopen("open");
  await ready();
  assert.equal(await start.count(), 0);
  await close();
  checks.push("The first start turns on no microphone and no screen access before the user selects Start Glide.");
  checks.push("Escape keeps the first-start screen for the next time. Start Glide removes it.");

  await reopen("type");
  await entry.waitFor({ timeout: 3000 });
  const alert = frame.getByRole("alert");
  const readReplies = (phase: "ready" | "missing", modelId: SpeechModelId = "supertonic-3") =>
    frame.evaluate(({ phase, modelId }) => window.glideVoice.readReplies(phase, modelId), { phase, modelId });
  const reply = (text: string) => frame.evaluate((text) => window.glideVoice.reply(text), text);
  const spoken = async (count: number) => {
    await frame.waitForFunction((count) => window.glideVoice.spoken().length === count, count, { timeout: 3000 });
    return (await frame.evaluate(() => window.glideVoice.spoken())).at(-1);
  };
  const english = "I opened the settings page for you.";
  const spanish = "He abierto la página de ajustes para ti.";
  const chinese = "我已经为你打开了设置页面。";
  await readReplies("ready");
  await reply(english);
  assert.deepEqual(await spoken(1), { text: english, language: "en" });
  await reply(spanish);
  assert.deepEqual(await spoken(2), { text: spanish, language: "es" });
  assert.equal(await alert.count(), 0);
  await reply(chinese);
  await alert.waitFor({ timeout: 3000 });
  assert.equal(await alert.innerText(), "Could not read the reply aloud. This language is not available yet.");
  await work("Working");
  await alert.waitFor({ state: "detached", timeout: 3000 });
  await readReplies("missing");
  await reply(english);
  await alert.waitFor({ timeout: 3000 });
  assert.equal(await alert.innerText(), "OpenBot could not read the reply aloud.");
  await readReplies("ready", "pokka");
  await reply(chinese);
  assert.deepEqual(await spoken(4), { text: chinese, language: "zh" });
  await alert.waitFor({ state: "detached", timeout: 3000 });
  await readReplies("ready", "elevenlabs-flash-v2.5");
  await reply(english);
  assert.deepEqual(await spoken(5), { text: english, language: null });
  await reply(english);
  await work("Working");
  assert.equal(await alert.count(), 0);
  await work("");
  await close();
  checks.push(
    "Speak replies sends the language of the reply to a local voice. The next work or reply removes a failure.",
  );
  checks.push("A voice that changes while Glide is open is used for the next reply. A cloud voice finds the language.");
  assert.equal(await frame.evaluate(() => window.glideVoice.blocked()), 0);
  assert.deepEqual(failures, []);
  passed = true;
} finally {
  const frame = page.frame({ name: surface.name });
  if (frame) {
    events = await frame.evaluate(() => window.glideVoice?.events ?? []).catch(() => []);
    await frame.evaluate(() => window.glideVoice?.dispose()).catch(() => undefined);
  }
  await removeTestFrame(page, surface).catch(() => undefined);
  await client.close();
  const path = writeReport(name, { passed, checks, events, failures });
  process.stdout.write(`${JSON.stringify({ passed, checks: checks.length, path })}\n`);
}
