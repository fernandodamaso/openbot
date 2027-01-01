import {
  type GlideWorkspace,
  SCREEN_ASSISTANT_QUEUE_LIMIT,
  SCREEN_ASSISTANT_TEXT,
  type ScreenAskPanelSize,
  type ScreenAssistantCommand,
  type ScreenAssistantView,
} from "@openbot/contracts/ipc";
import { ArrowUp, Button, Input, Mic, MicOff, Plus, Trash2, X } from "@openbot/ui";
import { createScrollFades } from "@openbot/ui/components/createScrollFades";
import { StopIcon } from "@openbot/ui/features/conversation/ConversationIcons";
import { TalkKeyCaps } from "@openbot/ui/features/conversation/TalkKeyCaps";
import { type TalkKeyBinding, talkKeyAria } from "@openbot/ui/features/conversation/talk-key";
import { bindTalkKey, TalkModePicker, type VoiceTalkMode } from "@openbot/ui/features/conversation/VoicePill";
import { VoiceWaveform } from "@openbot/ui/features/conversation/VoiceRecordingMorph";
import { useText } from "@openbot/ui/text";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  flush,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { currentDevicePlatform } from "../../send-shortcut-preference";
import { createVoiceConversation } from "../conversation/stores/voice-conversation-store";
import { useVoiceTalkKey } from "../conversation/voice-talk-key";
import { stopSpeech } from "../speech/speech-playback";
import { readScreenReply } from "../speech/speech-replies";
import { changeGlidePreferences, glidePreferences, markGlideWelcomeSeen, needsGlideWelcome } from "./glide-preference";
import { ScreenAssistantDrip } from "./ScreenAssistantDrip";
import { screenAskPort } from "./screen-ask-port";
import {
  createPillFocus,
  createPillWidth,
  createSettledWork,
  createSlowStart,
  type PillFit,
} from "./screen-assistant-pill";
import { createRandomShape, RESTING_SHAPE } from "./screen-assistant-shape";
import { microphoneLabel, screenEndCommand, screenStopCommand, voiceStatus } from "./screen-session";

export function ScreenAssistantPanel(props: {
  workspace: GlideWorkspace;
  topInset: number;
  shown: boolean;
  closing: boolean;
  talkHeld: boolean;
  onFace: (element: HTMLElement) => void;
  onClose: () => void;
}) {
  const { t, format, errorMessage, locale } = useText();
  const port = screenAskPort();
  const consentFades = createScrollFades();
  const [view, setView] = createSignal<ScreenAssistantView | null>(null);
  const [welcome, setWelcome] = createSignal(needsGlideWelcome());
  const [state, setState] = createStore({
    sharing: false,
    confirming: false,
    typing: false,
    hidingInput: false,
    sending: false,
    dispatching: 0,
    draft: "",
    error: "",
    speechError: "",
    started: false,
    stopping: false,
  });
  let input: HTMLInputElement | undefined;
  const [entryFace, setEntryFace] = createSignal<HTMLElement>();
  const inputVisible = () => state.typing || state.hidingInput;
  const inputClosing = (): true | undefined =>
    state.hidingInput || (props.closing && state.typing) ? true : undefined;
  const [mode, setMode] = createSignal<VoiceTalkMode>("open");
  const push = () => mode() === "push";
  const talkKey = useVoiceTalkKey(undefined, "glide");
  let talkPad: HTMLButtonElement | undefined;
  type TalkSource = "global" | "shortcut" | "Enter" | " " | number;
  let heldBy: TalkSource | undefined;
  let ended = false;
  let lastView: ScreenAssistantView | undefined;
  let lastSpokenReply = "";
  let replyReading = 0;
  const voice = createVoiceConversation({
    serverId: props.workspace.serverId,
    voice: port.voice,
    serverOnline: () => true,
    quick: true,
    screenUtterance: (phase, utteranceId) => {
      if (phase === "start") stopReply();
      if (!state.sharing || state.confirming || state.stopping) return;
      void port.screenAsk.assistantCommand({ kind: "speech", phase, utteranceId }).catch(() => {});
    },
    screenCommand: async (text, utteranceId) => {
      if (/^(?:uh+|um+|h+m+|erm+|er+)[.!?,…]?$/iu.test(text.trim())) return false;
      if (screenStopCommand(text, t("agent.screenAsk.live.stopWord"))) {
        await stop();
        return false;
      }
      if (screenEndCommand(text, t("agent.screenAsk.live.end"))) {
        close();
        return false;
      }
      return command({ kind: "say", text, voice: true, ...(state.sharing && utteranceId ? { utteranceId } : {}) });
    },
  });
  const microphoneBlocked = () =>
    currentDevicePlatform() === "darwin" && !state.error && voice.error() === t("composer.voice.blocked");
  const confirmation = () => view()?.confirmation;
  const busy = () => Boolean(view()?.busy || confirmation());
  const placeholder = () => (busy() ? t("agent.screenAsk.live.queue") : t("agent.screenAsk.live.type"));
  const submitLabel = () => (busy() ? t("agent.screenAsk.live.queue") : t("agent.dock.send"));
  const error = () => {
    const message = view()?.error;
    return (
      state.error ||
      (!state.typing && voice.error()) ||
      (message && errorMessage(new Error(message), t("error.computerUse.assistantFailed"))) ||
      state.speechError
    );
  };
  const welcoming = () => props.shown && welcome();
  const expanded = () => Boolean(confirmation() || error() || welcoming());
  const context = () =>
    [t("agent.screenAsk.live.title"), props.workspace.serverName, view()?.model].filter(Boolean).join(" · ");
  const listening = () => !voice.muted() && (voice.phase() === "listening" || voice.talking());
  const working = () => state.dispatching > 0 || busy() || voice.phase() === "thinking";
  const stoppable = () => working() || state.stopping;
  const endLabel = () => (stoppable() ? t("chat.awaiting.stop") : t("agent.screenAsk.live.end"));
  const talkLabel = () => (push() ? t("conversation.voice.holdToTalk") : microphoneLabel(voice, t));
  const showMuted = () => state.typing || (!push() && voice.muted());
  const live = () => !voice.muted();
  const hearing = () => voice.talking() || (listening() && !working());
  const transcribing = () => voice.phase() === "thinking" && !state.typing && !state.confirming;
  const answerable = () =>
    !state.typing && !state.confirming && !voice.error() && (push() || (live() && voice.phase() !== "starting"));
  const attending = () =>
    live() && !push() && working() && !state.typing && !state.confirming && voice.phase() !== "starting";
  const waving = () => hearing() || transcribing() || (attending() && voice.speaking()) || waveFit();
  const active = createMemo(() => busy() || state.dispatching > 0);
  const settledWork = createSettledWork(active);
  const folded = createMemo(() => settledWork() && !inputVisible() && !expanded() && !state.confirming);
  const opening = () => !welcome() && !state.started && props.workspace.glide.input === "open";
  const starting = createMemo(
    () => !push() && (opening() || (live() && (state.confirming || voice.phase() === "starting"))),
  );
  const slowStart = createSlowStart(() => props.shown && starting());
  const pillFocus = createPillFocus();
  const pillFit = createMemo((): PillFit => {
    if (inputVisible() || expanded()) return "full";
    if (voice.talking() || transcribing() || (attending() && voice.speaking())) return "wave";
    if (folded()) return "title";
    if (starting()) return slowStart() ? "title" : "wave";
    if (!live() || push() || state.confirming) return "full";
    return pillFocus.near() ? "controls" : "wave";
  });
  const slim = () => pillFit() === "title" || pillFit() === "wave";
  const waveFit = () => pillFit() === "wave" || pillFit() === "controls";
  const thinking = () => working() && !confirmation() && !waving() && !folded();
  const shaping = () => folded() && !waving() && !showMuted();
  const shortcut = (): TalkKeyBinding | undefined => {
    const key = props.workspace.modeShortcut;
    return key ? { key, platform: currentDevicePlatform() } : undefined;
  };
  const unheard = () => voice.muted() && voice.phase() !== "thinking" && voice.unheard();
  const keys = () => {
    if (state.typing || slim() || unheard() || (working() && !(push() && confirmation()))) return undefined;
    return push() ? talkKey() : shortcut();
  };
  const keyShortcut = () => (push() && !state.typing ? talkKeyAria(talkKey().key) : undefined);
  const talkPressed = () => (push() ? pressed(!voice.muted()) : undefined);
  const pressed = (value: boolean): "true" | "false" => (value ? "true" : "false");
  const status = () => {
    if (welcome()) return t("agent.screenAsk.live.title");
    if (state.confirming) return t("common.connecting");
    if (confirmation()) return view()?.title || t("chat.marker.status.needsAttention");
    if (voice.talking()) return voiceStatus(voice, { t, format }, t("common.connecting"));
    if (busy() || state.dispatching) return view()?.title || t("conversation.tasks.section.working");
    if (state.typing) return t("conversation.voice.phase.muted");
    if (unheard()) return t("composer.voice.noSpeechRecorded");
    if (voice.muted() && voice.phase() !== "thinking")
      return push() ? t("conversation.voice.holdToTalk") : t("conversation.voice.phase.muted");
    return voiceStatus(voice, { t, format }, t("common.connecting"));
  };
  const label = createMemo(status);
  const [pastLabel, setPastLabel] = createSignal("");
  let bar: HTMLElement | undefined;
  let title: HTMLElement | undefined;
  let glyph: SVGSVGElement | undefined;
  createRandomShape(shaping, () => glyph);
  let tools: HTMLElement | undefined;
  createEffect(label, (_, previous) => {
    setPastLabel(untrack(folded) ? (previous ?? "") : "");
  });
  createPillWidth(
    () => ({ fit: pillFit(), title: folded() && !active() ? undefined : label(), shown: props.shown }),
    () => ({ bar, title, tools }),
  );
  const fail = (cause: unknown) => {
    setState((next) => {
      next.error = errorMessage(cause, t("error.computerUse.assistantFailed"));
    });
  };
  function showSpeechError(message: string) {
    setState((next) => {
      next.speechError = message;
    });
  }
  function stopReply() {
    replyReading++;
    stopSpeech();
    showSpeechError("");
  }
  async function speakReply(text: string) {
    stopReply();
    const reading = replyReading;
    const isCurrent = () => reading === replyReading;
    try {
      const outcome = await readScreenReply(text, locale(), isCurrent);
      if (outcome === "unsupported" && isCurrent()) showSpeechError(t("composer.voice.languageUnsupported"));
    } catch (cause) {
      if (isCurrent()) showSpeechError(errorMessage(cause, t("composer.voice.readFailed")));
    }
  }
  async function command(next: ScreenAssistantCommand) {
    if (ended || state.confirming || state.stopping) return false;
    if (next.kind === "say") stopReply();
    setState((draft) => {
      draft.error = "";
      if (next.kind !== "prepare") draft.started = true;
      if (next.kind === "say") draft.dispatching++;
    });
    try {
      const response = port.screenAsk.assistantCommand(next);
      if (next.kind === "say") flush();
      await response;
      return true;
    } catch (cause) {
      fail(cause);
      return false;
    } finally {
      if (next.kind === "say")
        setState((draft) => {
          draft.dispatching--;
        });
    }
  }
  function end() {
    if (ended) return;
    ended = true;
    replyReading++;
    stopSpeech();
    voice.dispose();
  }
  onCleanup(end);
  createEffect(
    () => props.closing,
    (closing) => {
      if (closing) end();
    },
  );
  createEffect(
    () => voice.speaking() || voice.talking(),
    (active) => {
      if (active) stopReply();
    },
  );
  createEffect(
    () => {
      const reply = glidePreferences().speakReplies === true ? view()?.reply : null;
      const replyText = reply?.text.trim() ?? "";
      const replyKey = replyText ? (reply?.revision !== undefined ? `rev:${reply.revision}` : `text:${replyText}`) : "";
      return {
        replyText,
        replyKey,
        isBusy: busy(),
        talking: voice.speaking() || voice.talking(),
        ready: !ended && !state.stopping,
      };
    },
    ({ replyText, replyKey, isBusy, talking, ready }) => {
      if (!replyText || isBusy) {
        stopReply();
        if (!replyText) lastSpokenReply = "";
        return;
      }
      if (!ready || replyKey === lastSpokenReply) return;
      lastSpokenReply = replyKey;
      if (talking) return;
      void speakReply(replyText);
    },
  );
  function close() {
    if (ended) return;
    end();
    props.onClose();
  }
  async function stop() {
    if (state.stopping) return;
    stopReply();
    cancelTalking();
    voice.interrupt();
    setState((next) => {
      next.stopping = true;
      next.error = "";
    });
    try {
      await port.screenAsk.stopControl();
    } catch (cause) {
      fail(cause);
    } finally {
      setState((next) => {
        next.stopping = false;
      });
    }
  }
  function stopOrClose(event: MouseEvent) {
    const repeatedClick = event.detail > 1;
    if (state.stopping && !repeatedClick) close();
    else if (stoppable()) void stop();
    else if (!repeatedClick) close();
  }
  async function startSharing() {
    setState((next) => {
      next.confirming = true;
      next.error = "";
    });
    try {
      const sharing = await port.screenAsk.setIncludeScreen(true);
      if (sharing) {
        lastView = undefined;
        setView(null);
      }
      setState((next) => {
        next.sharing = sharing;
      });
      return sharing;
    } catch (cause) {
      fail(cause);
      return false;
    } finally {
      setState((next) => {
        next.confirming = false;
      });
    }
  }
  function prepare() {
    if (state.confirming || state.stopping) return;
    void port.screenAsk.assistantCommand({ kind: "prepare" }).catch(() => {});
  }
  function microphoneToggle() {
    if (ended) return;
    pillFocus.leave();
    if (voice.muted()) prepare();
    setState((next) => {
      next.started = true;
      next.error = "";
    });
    voice.toggleMute();
  }
  function chooseMode(next: VoiceTalkMode) {
    if (changeMode(next)) changeGlidePreferences({ input: next });
  }
  function changeMode(next: VoiceTalkMode) {
    if (ended || welcome() || state.typing || state.confirming || next === mode()) return false;
    cancelTalking();
    setMode(next);
    voice.setTalkMode(next);
    setState((draft) => {
      draft.started = true;
      draft.error = "";
    });
    prepare();
    return true;
  }
  function canTalk() {
    return (
      !ended &&
      props.shown &&
      !props.closing &&
      !welcome() &&
      push() &&
      !state.typing &&
      !state.confirming &&
      !state.stopping
    );
  }
  function startTalking(source: TalkSource) {
    if (!canTalk() || voice.talking()) return;
    heldBy = source;
    prepare();
    voice.startTalking();
  }
  function cancelTalking() {
    heldBy = undefined;
    voice.cancelTalking();
  }
  function blurTalking() {
    if (heldBy !== "global") cancelTalking();
  }
  function finishTalking(source: TalkSource) {
    if (heldBy !== source) return;
    heldBy = undefined;
    voice.stopTalking();
  }
  function hold(event: PointerEvent & { currentTarget: HTMLButtonElement }) {
    if (!canTalk() || voice.talking() || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    startTalking(event.pointerId);
  }
  function cancelPointer(event: PointerEvent) {
    if (heldBy === event.pointerId) cancelTalking();
  }
  function press(event: KeyboardEvent) {
    if (!canTalk() || event.isComposing || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    if (!event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) startTalking(event.key);
  }
  function release(event: KeyboardEvent) {
    if (!push() || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    finishTalking(event.key);
  }
  function talkInstead() {
    if (ended) return;
    setState((next) => {
      next.typing = false;
      next.hidingInput = true;
    });
    microphoneToggle();
  }
  createEffect(
    () => ({ ready: props.talkHeld && canTalk(), talkHeld: props.talkHeld }),
    ({ ready, talkHeld }) => {
      untrack(() => {
        if (ready) {
          if (heldBy === "shortcut") heldBy = "global";
          else startTalking("global");
        } else if (!talkHeld) finishTalking("global");
        else if (heldBy === "global") cancelTalking();
      });
    },
  );
  createEffect(
    () => glidePreferences().input,
    (next, previous) => {
      if (previous === undefined) return;
      untrack(() => {
        if (welcome()) close();
        else if (next === "open" || next === "push") changeMode(next);
      });
    },
  );
  createEffect(
    () => props.shown && state.typing && !confirmation(),
    (typing) => {
      if (typing && !ended) input?.focus({ preventScroll: true });
    },
  );
  async function send() {
    const text = state.draft.trim();
    if (!state.typing || !text || state.sending || confirmation()) return;
    setState((next) => {
      next.sending = true;
    });
    const sent = await command({ kind: "say", text });
    setState((next) => {
      next.sending = false;
      if (!sent || text !== next.draft.trim()) return;
      next.draft = "";
    });
  }
  createEffect(
    () => props.shown && !welcome() && props.workspace.glide,
    (glide) => {
      if (!glide || ended) return;
      setState((next) => {
        next.started = true;
        next.typing = glide.input === "type";
      });
      if (glide.input === "push") {
        setMode("push");
        voice.setTalkMode("push");
      }
      untrack(() => {
        if (glide.input === "open") voice.toggleMute();
        if (glide.screen) void startSharing();
        else if (glide.input !== "muted") prepare();
      });
    },
  );
  function acceptWelcome() {
    markGlideWelcomeSeen();
    setWelcome(false);
  }
  function panelSize(): ScreenAskPanelSize {
    if (inputVisible()) return expanded() ? "typing-expanded" : "typing";
    return !expanded();
  }
  let previousSize: ScreenAskPanelSize = true;
  createEffect(panelSize, (size) => {
    if (ended || previousSize === size) return;
    previousSize = size;
    void port.screenAsk.setCompact(size).catch(fail);
  });
  onSettled(() => {
    const unbind = bindTalkKey(
      {
        get talkKey() {
          return talkKey();
        },
        onTalkStart: () => startTalking("shortcut"),
        onTalkEnd: () => finishTalking("shortcut"),
        onTalkCancel: () => {
          if (heldBy === "shortcut") cancelTalking();
        },
        onTalkBlur: blurTalking,
      },
      () => canTalk() && !voice.talking(),
      () => talkPad,
    );
    const unlisten = port.screenAsk.onAssistantView((next) => {
      if (ended) return;
      if (next.confirmation && next.confirmation.requestId !== lastView?.confirmation?.requestId) {
        cancelTalking();
        voice.interrupt();
      }
      if (lastView?.queued === SCREEN_ASSISTANT_QUEUE_LIMIT && next.queued !== SCREEN_ASSISTANT_QUEUE_LIMIT) {
        setState((draft) => {
          if (draft.error === t("error.computerUse.queueFull")) draft.error = "";
        });
      }
      lastView = next;
      const focused = document.activeElement;
      setView(next);
      flush();
      if (focused && !focused.isConnected && document.activeElement === document.body)
        talkPad?.focus({ preventScroll: true });
    });
    const key = (event: KeyboardEvent) => {
      if (ended || event.isComposing || event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (working() && !state.stopping) void stop();
        else if (!event.repeat) close();
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      unbind();
      unlisten();
      consentFades.stop();
      window.removeEventListener("keydown", key);
    };
  });
  return (
    <section
      class="screen-assistant"
      inert={props.closing}
      style={{ "--glide-inset": `${props.topInset}px` }}
      data-opening={props.shown ? undefined : ""}
      data-expanded={expanded() ? "" : undefined}
      data-folded={slim() ? "" : undefined}
      aria-label={t("agent.screenAsk.live.title")}
      data-input={inputVisible() ? "" : undefined}
    >
      <div
        class="screen-assistant-bar"
        ref={(element) => {
          bar = element;
          props.onFace(element);
        }}
        onPointerLeave={pillFocus.leave}
        onFocusIn={pillFocus.focusIn}
        onFocusOut={pillFocus.focusOut}
      >
        <div class="screen-assistant-head" title={context()}>
          <Button
            class="screen-assistant-talk"
            ref={talkPad}
            aria-keyshortcuts={keyShortcut()}
            data-push={push() ? "" : undefined}
            variant="ghost"
            aria-label={talkLabel()}
            title={talkLabel()}
            aria-pressed={talkPressed()}
            aria-busy={pressed(working())}
            data-waving={waving() ? "" : undefined}
            data-transcribing={transcribing() || starting() ? "" : undefined}
            data-attending={attending() && confirmation() ? "" : undefined}
            data-thinking={thinking() ? "" : undefined}
            disabled={state.confirming || welcome()}
            onClick={() => {
              if (state.typing) talkInstead();
              else if (!push()) microphoneToggle();
            }}
            onPointerDown={hold}
            onPointerUp={(event: PointerEvent) => finishTalking(event.pointerId)}
            onPointerCancel={cancelPointer}
            onLostPointerCapture={cancelPointer}
            onKeyDown={press}
            onKeyUp={release}
            onBlur={blurTalking}
            onPointerEnter={pillFocus.enter}
          >
            <span class="screen-assistant-face" data-shaping={shaping() ? "" : undefined}>
              <Show when={showMuted()} fallback={<Mic aria-hidden="true" />}>
                <MicOff aria-hidden="true" />
              </Show>
              <span class="screen-assistant-glyph" aria-hidden="true">
                <svg aria-hidden="true" viewBox="1.5 1.5 21 21" ref={glyph}>
                  <path d={RESTING_SHAPE} />
                </svg>
              </span>
            </span>
            <span class="screen-assistant-morph">
              <span class="screen-assistant-talk-row">
                <Show when={keys()}>
                  {(binding) => <TalkKeyCaps binding={binding()} class="screen-assistant-keys" />}
                </Show>
                <span class="screen-assistant-status">
                  <Show when={label()} keyed>
                    {(text) => (
                      <span
                        class="screen-assistant-title"
                        ref={(element) => {
                          title = element;
                          element.toggleAttribute("data-next", untrack(folded));
                        }}
                      >
                        {text}
                      </span>
                    )}
                  </Show>
                </span>
                <Show when={pastLabel()} keyed>
                  {(text) => (
                    <span
                      class="screen-assistant-title-past"
                      aria-hidden="true"
                      onAnimationEnd={() => setPastLabel("")}
                    >
                      {text}
                    </span>
                  )}
                </Show>
              </span>
              <span class="screen-assistant-listening" aria-hidden="true">
                <VoiceWaveform levels={voice.levels()} class="screen-assistant-wave" />
              </span>
            </span>
          </Button>
          <span class="sr-only" role="status">
            {label()}
          </span>
          <div class="screen-assistant-fold" inert={slim()}>
            <div
              class="screen-assistant-tools"
              ref={(element) => {
                tools = element;
              }}
            >
              <Show when={!welcome()}>
                <div class="screen-assistant-voice-modes" inert={state.typing}>
                  <TalkModePicker talkMode={mode()} onTalkModeChange={chooseMode} />
                </div>
              </Show>
              <Show when={view()?.reply || view()?.marks.length}>
                <Button
                  size="icon-sm"
                  aria-label={t("agent.screenAsk.live.clear")}
                  title={t("agent.screenAsk.live.clear")}
                  variant="ghost"
                  onClick={() => void command({ kind: "clear" })}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </Show>
            </div>
          </div>
          <div class="screen-assistant-tools">
            <Button
              size="icon-sm"
              variant="ghost"
              class="screen-assistant-end"
              data-stop={stoppable() ? "" : undefined}
              aria-label={endLabel()}
              title={endLabel()}
              onClick={stopOrClose}
            >
              <X aria-hidden="true" />
              <StopIcon />
            </Button>
          </div>
        </div>
        <Show when={confirmation()}>
          {(request) => (
            <section class="screen-assistant-consent" aria-labelledby="screen-assistant-request">
              <strong
                id="screen-assistant-request"
                role="alert"
                ref={consentFades.bind}
                class={consentFades.classes()}
                onScroll={consentFades.measure}
              >
                {request().text}
              </strong>
              <div>
                <Show when={answerable()}>
                  <span class="screen-assistant-answer">{t("agent.screenAsk.live.approveByVoice")}</span>
                </Show>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void command({ kind: "dismiss", requestId: request().requestId })}
                >
                  {t("common.cancel")}
                </Button>
                <Button size="sm" onClick={() => void command({ kind: "accept", requestId: request().requestId })}>
                  {t("agent.screenAsk.live.approve")}
                </Button>
              </div>
            </section>
          )}
        </Show>
        <Show when={welcoming()}>
          <section class="screen-assistant-consent">
            <p ref={consentFades.bind} class={consentFades.classes()} onScroll={consentFades.measure}>
              {t("agent.screenAsk.live.welcome")}
            </p>
            <div>
              <Button size="sm" onClick={acceptWelcome}>
                {t("agent.screenAsk.live.start")}
              </Button>
            </div>
          </section>
        </Show>
        <Show when={!confirmation() && error()}>
          {(message) => (
            <div role="alert" class="screen-assistant-error">
              {message()}
              <Show when={microphoneBlocked()}>
                <Button variant="outline" size="sm" onClick={() => void port.screenAsk.requestMicrophone().catch(fail)}>
                  {t("settings.testNotification.openSettings")}
                </Button>
              </Show>
              <Show when={!state.error && !state.typing && !microphoneBlocked() && voice.settingsHelp()}>
                <Button variant="outline" size="sm" onClick={() => void port.screenAsk.openVoiceSettings().catch(fail)}>
                  {t("conversation.voice.openSettings")}
                </Button>
              </Show>
            </div>
          )}
        </Show>
      </div>
      <div
        class="screen-assistant-input"
        hidden={!inputVisible()}
        inert={!state.typing}
        aria-hidden={pressed(!state.typing)}
      >
        <ScreenAssistantDrip
          shown={state.typing}
          anchor={talkPad}
          face={entryFace()}
          closing={inputClosing()}
          onClosed={() => {
            if (!ended)
              setState((next) => {
                next.hidingInput = false;
              });
          }}
        />
        <form
          class="screen-assistant-entry"
          ref={setEntryFace}
          aria-busy={pressed(working())}
          onSubmit={(event) => {
            event.preventDefault();
            input?.focus();
            void send();
          }}
        >
          <div class="screen-assistant-field">
            <Input
              ref={input}
              value={state.draft}
              disabled={Boolean(confirmation())}
              maxlength={SCREEN_ASSISTANT_TEXT}
              placeholder={placeholder()}
              aria-label={t("agent.screenAsk.live.type")}
              onValueChange={(value) =>
                setState((next) => {
                  next.draft = value;
                })
              }
            />
            <Button
              size="icon-sm"
              type="submit"
              aria-label={submitLabel()}
              title={submitLabel()}
              disabled={!state.draft.trim() || state.confirming || state.sending || Boolean(confirmation())}
            >
              <Show when={busy()} fallback={<ArrowUp aria-hidden="true" />}>
                <Plus aria-hidden="true" />
              </Show>
            </Button>
          </div>
        </form>
      </div>
    </section>
  );
}
