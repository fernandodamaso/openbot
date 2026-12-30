import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  AGENT_DOCK_LIMITS,
  LOCAL_SERVER_ID,
  type ScreenAskQuickLaunch,
  type ScreenAskRect,
  type ScreenAskReplies,
  type ScreenAskSession,
  type ScreenAskSnapshot,
  screenAskPanel,
} from "@openbot/contracts/ipc";
import { AudioLines, ChevronsDownUp, ChevronsUpDown, IconButton, Maximize2, Pencil, Scan, X } from "@openbot/ui";
import { AgentDockComposer } from "@openbot/ui/features/agent-dock/AgentDockChat";
import { AgentAvatar } from "@openbot/ui/features/agents/AgentAvatar";
import { AgentSearchSelect } from "@openbot/ui/features/agents/AgentSearchSelect";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, createStore, flush, onCleanup, onSettled, Show } from "solid-js";
import { deviceSendShortcut } from "../../send-shortcut-preference";
import { composerVoice, createAgentDockVoice } from "../agent-dock/agent-dock-voice";
import { reportUnsavedWork } from "../updates/unsaved-work";
import { ScreenAskConversation } from "./ScreenAskConversation";
import { ScreenAssistantDrip } from "./ScreenAssistantDrip";
import { ScreenAssistantPanel } from "./ScreenAssistantPanel";
import { createScreenMarkup, ScreenEditor } from "./ScreenEditor";
import { ScreenSelection } from "./ScreenSelection";
import { ScreenSessionBar } from "./ScreenSessionBar";
import { markShortcutWelcomeSeen, needsShortcutWelcome } from "./ScreenShortcutWelcome";
import { screenAskPort, sendScreenQuestion } from "./screen-ask-port";
import { selectedImage, selectionPixels, sessionImage, showScreenImage } from "./screen-image";
import { paintMarks, type ScreenMark } from "./screen-markup";
import { screenSessionTasks } from "./screen-session";
import { selectionBetween } from "./screen-targets";

type Preview = Pick<ScreenAskSnapshot, "cursor" | "workArea"> &
  Pick<ReturnType<typeof showScreenImage>, "targets" | "view">;

interface QuestionState {
  agentId: string;
  draft: string;
  selection: ScreenAskRect | null;
  dragging: boolean;
  focus: number;
  sending: boolean;
  error: string | null;
  height: number;
  thumbnails: { id: string; src: string }[];
  stopping: boolean;
  pending: { id: string; text: string }[];
}

export function ScreenAskSurface() {
  const { t, errorMessage } = useText();
  const port = screenAskPort();
  let canvas!: HTMLCanvasElement;
  let overlay!: HTMLCanvasElement;
  const [welcome, setWelcome] = createSignal(false);
  const [editing, setEditing] = createSignal(false);
  const markup = createScreenMarkup();
  let sending = false;
  let changedAgent = false;
  let retry: { key: string; id: string; marks: readonly ScreenMark[] } | undefined;
  const [preview, setPreview] = createSignal<Preview | null>(null);
  const [targetsReady, setTargetsReady] = createSignal(false);
  const [workspace, setWorkspace] = createSignal<ScreenAskSnapshot["workspace"]>();
  const [replies, setReplies] = createSignal<ScreenAskReplies>();
  const [chatting, setChatting] = createSignal(false);
  const [session, setSession] = createSignal<ScreenAskSession>();
  const [quick, setQuick] = createSignal<ScreenAskQuickLaunch>();
  const [quickShown, setQuickShown] = createSignal(false);
  const [talkHeld, setTalkHeld] = createSignal(false);
  const [closing, setClosing] = createSignal<number>();
  const [face, setFace] = createSignal<HTMLElement>();
  const [compact, setCompact] = createSignal(false);
  let tasks: ReturnType<typeof screenSessionTasks> | undefined;
  let revision = 0;
  let sendingMessage: Promise<string> | undefined;
  let running: Promise<boolean> | undefined;
  const [state, setState] = createStore<QuestionState>({
    agentId: "",
    draft: "",
    selection: null,
    dragging: false,
    focus: 0,
    sending: false,
    error: null,
    height: 56,
    thumbnails: [],
    stopping: false,
    pending: [],
  });
  const [topInset, setTopInset] = createSignal(0);
  const agent = createMemo(() => workspace()?.agents.find((item) => item.id === state.agentId));
  const voice = createAgentDockVoice(() => workspace()?.serverId ?? "");
  reportUnsavedWork("screen-ask", () => (state.sending || state.draft.trim() !== "" ? ["draft"] : []));
  const blocked = () => state.sending || voice.phase !== "idle";
  const closeDisabled = () => state.sending && !session();
  const close = () => {
    revision++;
    window.close();
  };
  const focus = () =>
    setState((s) => {
      s.focus++;
    });
  const setDraft = (value: string) =>
    setState((s) => {
      s.draft = value;
    });
  const showError = (message: string) => {
    setState((s) => {
      s.error = message;
    });
  };
  const clearError = () =>
    setState((s) => {
      s.error = null;
    });
  const replaceError = (shown: string | null, next: string | null) =>
    setState((s) => {
      if (s.error === shown) s.error = next;
    });

  const area = createMemo(() => {
    const image = preview();
    if (image && state.selection) return selectionPixels(canvas, state.selection, image.view);
  });
  createEffect(
    () => preview() && markup.marks(),
    (marks) => {
      if (!marks?.length) {
        overlay.width = 0;
        return;
      }
      overlay.width = canvas.width;
      overlay.height = canvas.height;
      const drawing = overlay.getContext("2d");
      if (drawing) paintMarks(drawing, { x: 0, y: 0, width: canvas.width, height: canvas.height }, marks);
    },
  );

  function finishEditing() {
    setEditing(false);
    focus();
  }

  function select(selection: ScreenAskRect | null, prompt = true) {
    setWelcome(false);
    setEditing(false);
    setState((s) => {
      s.selection = selection;
      s.error = null;
      if (prompt) s.focus++;
    });
  }

  createEffect(
    () => {
      const current = workspace();
      if (!current || !preview() || state.sending) return;
      return {
        serverId: current.serverId,
        agentId: state.agentId,
        text: state.draft.slice(0, INPUT_LIMITS.messageText),
      };
    },
    (draft) => {
      if (draft) void port.screenAsk.rememberDraft(draft).catch(() => undefined);
    },
  );

  async function showQuick(launch: ScreenAskQuickLaunch) {
    setTopInset(launch.topInset ?? 0);
    const current = quick();
    if (current && !closing() && current.workspace.serverId === launch.workspace.serverId) return;
    setClosing(undefined);
    setQuickShown(false);
    setTalkHeld(false);
    setQuick(launch);
    flush();
    try {
      await port.screenAsk.ready();
      if (quick() === launch && !closing()) setQuickShown(true);
    } catch {
      if (quick() === launch && !closing()) close();
    }
  }

  function dismissQuick() {
    const launch = quick();
    if (!launch || closing()) return;
    void port.screenAsk.dismissMode().catch(() => {
      if (quick() === launch && !closing()) close();
    });
  }

  function finishClose(id: number) {
    if (closing() !== id) return;
    setQuick(undefined);
    setFace(undefined);
    setQuickShown(false);
    setClosing(undefined);
    void port.screenAsk.modeClosed(id).catch(() => {});
  }

  async function load() {
    const loaded = revision;
    const launch = await port.screenAsk.takeSnapshot();
    if ("mode" in launch) return showQuick(launch);
    const { workspace } = launch;
    const { image, cursor, workArea, draft } = launch;
    const { view, targets, warmTargets } = showScreenImage(canvas, image);
    setTargetsReady(false);
    setState((s) => {
      s.agentId = workspace.agentId;
      s.draft = draft ?? "";
    });
    const firstUse = workspace.shortcut !== null && needsShortcutWelcome();
    setWelcome(firstUse);
    setWorkspace(workspace);
    setPreview({
      cursor,
      workArea,
      view,
      targets: (point) => (targetsReady() ? targets(point) : null),
    });
    flush();
    await port.screenAsk.ready();
    if (firstUse) markShortcutWelcomeSeen();
    requestAnimationFrame(() => {
      if (revision !== loaded || !preview()) return;
      warmTargets();
      setTargetsReady(true);
    });
  }

  onSettled(() => {
    const unlisten = port.screenAsk.onModeChange((change) => {
      if (change.mode === "quick") void showQuick(change);
      else if (change.mode === "talk") setTalkHeld(change.held);
      else if (quick()) setClosing(change.id);
    });
    const unsubscribe = port.screenAsk.onReplies((update) => {
      if (update.messageId !== replies()?.messageId) return;
      setReplies(update);
      void tasks?.observe(update.running).catch(stopFailed);
      if (update.wait && compact()) void resizeSession(false);
      setState((s) => {
        s.pending = s.pending.filter((row) => !update.messages.some((item) => item.id === row.id));
      });
    });
    const onKey = (event: KeyboardEvent) => {
      if (quick() || event.key !== "Escape" || event.defaultPrevented || event.isComposing || (sending && !session()))
        return;
      if (document.querySelector(".ui-action-menu, .mention-picker")) return;
      if (voice.phase !== "idle") voice.onCancel();
      else if (editing()) finishEditing();
      else close();
    };
    window.addEventListener("keydown", onKey);
    void load().catch(close);
    return () => {
      revision++;
      unlisten();
      unsubscribe();
      window.removeEventListener("keydown", onKey);
    };
  });

  async function openChat(agentId = state.agentId) {
    const serverId = workspace()?.serverId;
    if (!serverId) return;
    try {
      if (replies() && agentId === state.agentId) await port.screenAsk.openMainChat();
      else await port.openChatWindow({ agentId, serverId });
      close();
    } catch (error) {
      showError(errorMessage(error, t("error.backend.windowUnavailable")));
    }
  }

  async function startSession() {
    const serverId = workspace()?.serverId;
    const pixels = area();
    if (blocked() || !serverId || !pixels || !state.selection) return;
    const input: ScreenAskSession = {
      agentId: state.agentId,
      serverId,
      area: { ...pixels },
      covers: markup
        .marks()
        .filter((mark) => mark.tool === "cover")
        .map((mark) => selectionBetween(mark.start, mark.end))
        .filter((rect) => rect.width > 0 && rect.height > 0),
    };
    sending = true;
    setState((s) => {
      s.sending = true;
      s.error = null;
    });
    try {
      if (!(await port.screenAsk.startSession(input))) return;
      tasks = screenSessionTasks(port, input);
      retry = undefined;
      canvas.width = 0;
      setPreview(null);
      setEditing(false);
      setSession(input);
      setChatting(true);
    } catch (error) {
      showError(errorMessage(error, t("error.backend.windowUnavailable")));
    } finally {
      sending = false;
      setState((s) => {
        s.sending = false;
        s.focus++;
      });
    }
  }

  async function resizeSession(next: boolean) {
    if (!session() || next === compact()) return;
    try {
      await port.screenAsk.setCompact(next);
      setCompact(next);
    } catch (error) {
      showError(errorMessage(error, t("error.backend.windowUnavailable")));
    }
  }

  const sizeLabel = () => (compact() ? t("agent.screenAsk.live.expand") : t("agent.screenAsk.live.collapse"));

  function stopFailed(error: unknown) {
    if (compact()) void resizeSession(false);
    showError(errorMessage(error, t("conversation.threads.error.stop")));
  }

  async function stopSessionTask() {
    if (!tasks || state.stopping) return;
    revision++;
    retry = undefined;
    setState((s) => {
      s.stopping = true;
      s.error = null;
    });
    try {
      await tasks.stop(sendingMessage);
    } catch (error) {
      stopFailed(error);
    } finally {
      setState((s) => {
        s.stopping = false;
      });
    }
  }

  async function submitSpoken(text: string): Promise<boolean> {
    const current = revision;
    while (running) await running;
    if (current !== revision) return false;
    if (!state.stopping) return submit(text, true);
    if (!state.draft) setDraft(text);
    void resizeSession(false);
    return false;
  }

  function submit(value: string, spoken = false): Promise<boolean> {
    if (running) return Promise.resolve(false);
    running = send(value, spoken).finally(() => {
      running = undefined;
    });
    return running;
  }

  async function send(value: string, spoken: boolean): Promise<boolean> {
    const text = value.trim();
    const serverId = workspace()?.serverId;
    const { agentId, selection } = state;
    if (sending || state.stopping || !serverId || !agentId || !text || !selection) return false;
    const current = revision;
    const active = session();
    const cancelled = () => current !== revision;
    sending = true;
    setState((s) => {
      s.error = null;
      s.sending = true;
    });
    const image = preview();
    const key = JSON.stringify([agentId, text, image ? selection : null]);
    const marks = markup.marks();
    const previousId = retry?.key === key && retry.marks === marks ? retry.id : undefined;
    retry = { key, id: previousId ?? crypto.randomUUID(), marks };
    try {
      const markSending = image ? port.screenAsk.setSending(true) : undefined;
      const cropPromise = active
        ? port.screenAsk.captureSession().then((captured) => sessionImage(captured, active.area, marks))
        : image
          ? selectedImage(canvas, selection, image.view, marks)
          : Promise.resolve(undefined);
      const [crop] = await Promise.all([cropPromise, markSending]);
      if (cancelled()) return false;
      sendingMessage = sendScreenQuestion(
        port.agent,
        { agentId, serverId, text, clientMessageId: retry.id },
        crop && { blob: crop.blob, retry: Boolean(previousId), cancelled },
      );
      const messageId = await sendingMessage;
      sendingMessage = undefined;
      if (tasks && !cancelled()) void tasks.followUp(messageId, cancelled).catch(() => undefined);
      retry = undefined;
      const delivered = replies()?.messages.some((message) => message.id === messageId);
      setState((s) => {
        if (!spoken) s.draft = "";
        if (!delivered) s.pending.push({ id: messageId, text });
        if (crop) {
          s.thumbnails.push({ id: messageId, src: crop.thumbnail });
          if (s.thumbnails.length > AGENT_DOCK_LIMITS.messages) s.thumbnails.shift();
        }
      });
      if ((crop || active) && !replies()) {
        canvas.width = 0;
        setPreview(null);
        setEditing(false);
        if (!active) markup.clear();
        setReplies({ serverId, agentId, messageId, messages: [], state: "working", wait: null });
        flush();
        try {
          await port.screenAsk.showChat({
            serverId,
            agentId,
            messageId,
            selection: { ...selection },
          });
        } catch {
          await openChat();
        }
        setChatting(true);
      }
      return true;
    } catch (error) {
      if (image) await port.screenAsk.setSending(false).catch(() => undefined);
      if (!cancelled()) {
        if (compact()) void resizeSession(false);
        if (spoken && !state.draft) setDraft(text);
        showError(errorMessage(error, t("chat.errorStatus.send")));
      }
      return false;
    } finally {
      sendingMessage = undefined;
      sending = false;
      setState((s) => {
        s.sending = false;
        if (!spoken) s.focus++;
      });
    }
  }

  const microphone = composerVoice(
    voice,
    () => ({
      seatKey: state.agentId,
      draft: () => state.draft,
      setDraft,
      send: (text) => void submit(text),
      showError,
      clearError,
      replaceError,
      focus,
    }),
    () => state.sending,
  );
  const hint = () => t("agent.screenAsk.live.hint", { command: t("agent.screenAsk.live.stopWord") });
  const expanded = (): "true" | "false" => (compact() ? "false" : "true");
  const closeLabel = () => (session() ? t("agent.screenAsk.live.end") : t("common.close"));
  const dictation = () => (session() ? undefined : microphone);
  const measure = new ResizeObserver(([entry]) => {
    if (!entry || !preview() || editing()) return;
    const height = Math.ceil(entry.borderBoxSize[0]?.blockSize ?? entry.target.getBoundingClientRect().height);
    if (height > 0)
      setState((s) => {
        s.height = height;
      });
  });
  onCleanup(() => measure.disconnect());
  const placement = () => {
    const image = preview();
    if (!image || !state.selection) return;
    const { workArea } = image;
    const barWidth = workspace()?.serverId === LOCAL_SERVER_ID ? 544 : 608;
    if (editing()) {
      const width = Math.min(workArea.width - 24, Math.max(barWidth + 16, Math.min(960, (area()?.width ?? 0) + 32)));
      const left = workArea.x + Math.round((workArea.width - width) / 2);
      const top = workArea.y + workArea.height / 2;
      return { top: `${top}px`, left: `${left}px`, width: `${width}px`, "max-height": `${workArea.height - 24}px` };
    }
    const panel = screenAskPanel(workArea, state.selection, { width: barWidth, height: state.height });
    return { top: `${panel.y}px`, left: `${panel.x}px`, width: `${panel.width}px` };
  };
  const placeholder = () =>
    chatting() ? t("composer.placeholder.message", { name: agent()?.name ?? "" }) : t("agent.screenAsk.question");
  const subtitle = () => {
    if (state.sending) return t("common.sending");
    const status = replies()?.state;
    if (status === "queued") return t("chat.marker.status.queued");
    if (status === "failed") return t("chat.marker.status.failed");
    if (status === "unavailable") return t("chat.messageUnavailable");
    if (status === "working") return t("agent.dock.working");
    const last = replies()?.messages.at(-1);
    if (compact() && last?.author === "agent" && last.body) return last.body;
    return workspace()?.serverName;
  };
  return (
    <>
      <Show when={Boolean(quick())}>
        <ScreenAssistantDrip shown={quickShown()} face={face()} closing={closing()} onClosed={finishClose} />
      </Show>
      <Show when={quick()} keyed>
        {(launch) => (
          <ScreenAssistantPanel
            workspace={launch.workspace}
            topInset={topInset()}
            shown={quickShown()}
            closing={Boolean(closing())}
            talkHeld={talkHeld()}
            onFace={setFace}
            onClose={dismissQuick}
          />
        )}
      </Show>
      <canvas ref={canvas} hidden={!preview()} inert class="screen-ask-image" />
      <canvas ref={overlay} hidden={!preview() || !markup.marks().length} inert class="screen-ask-image" />
      <Show when={editing()}>
        <div class="screen-editor-scrim" />
      </Show>
      <Show when={!editing() && preview()}>
        {(image) => (
          <ScreenSelection
            welcome={welcome()}
            onDismissWelcome={() => setWelcome(false)}
            view={image().view}
            targets={image().targets}
            cursor={image().cursor}
            agent={agent()}
            workArea={image().workArea}
            selection={state.selection}
            disabled={blocked()}
            onSelect={select}
            onDrag={(dragging) =>
              setState((s) => {
                s.dragging = dragging;
              })
            }
            onClose={close}
          />
        )}
      </Show>
      <Show when={state.selection && workspace()}>
        {(source) => (
          <section
            ref={(element) => measure.observe(element)}
            class="screen-ask-panel"
            aria-label={t("agent.screenAsk.title")}
            data-chat={chatting() ? "" : undefined}
            data-compact={compact() ? "" : undefined}
            data-editing={editing() ? "" : undefined}
            data-hidden={state.dragging || (!preview() && !chatting()) ? "" : undefined}
            style={placement()}
          >
            <Show when={editing() && area()}>
              {(crop) => (
                <ScreenEditor
                  source={canvas}
                  area={crop()}
                  markup={markup}
                  disabled={blocked()}
                  onDone={finishEditing}
                />
              )}
            </Show>
            <Show when={chatting()}>
              <header class="screen-ask-header">
                <AgentAvatar agent={agent()} class="agent-dock-chat-avatar" motion="idle" />
                <div class="agent-dock-chat-title">
                  <strong>{agent()?.name}</strong>
                  <span title={source().serverName}>{subtitle()}</span>
                </div>
                <Show when={session()}>
                  <span class="screen-session-badge">{t("agent.screenAsk.live.title")}</span>
                </Show>
                <Show when={session()}>
                  <IconButton
                    label={sizeLabel()}
                    tooltip={sizeLabel()}
                    variant="ghost"
                    aria-expanded={expanded()}
                    disabled={state.sending}
                    onClick={() => void resizeSession(!compact())}
                  >
                    <Show when={compact()} fallback={<ChevronsDownUp aria-hidden="true" />}>
                      <ChevronsUpDown aria-hidden="true" />
                    </Show>
                  </IconButton>
                </Show>
                <Show when={!compact()}>
                  <IconButton label={t("conversation.header.mainChat")} variant="ghost" onClick={() => void openChat()}>
                    <Maximize2 aria-hidden="true" />
                  </IconButton>
                </Show>
                <IconButton label={closeLabel()} variant="ghost" disabled={closeDisabled()} onClick={close}>
                  <X aria-hidden="true" />
                </IconButton>
              </header>
            </Show>
            <Show when={session() && !compact() && !replies()}>
              <div class="screen-session-intro">
                <AudioLines aria-hidden="true" />
                <strong>{t("agent.screenAsk.live.prompt")}</strong>
                <p>{hint()}</p>
              </div>
            </Show>
            <Show when={!compact() && replies()}>
              {(chat) => (
                <ScreenAskConversation
                  replies={chat()}
                  agents={source().agents}
                  pending={state.pending}
                  thumbnails={state.thumbnails}
                  onOpenChat={(id) => void openChat(id)}
                />
              )}
            </Show>
            <Show when={state.error}>
              {(error) => (
                <p role="alert" class="agent-dock-error">
                  {error()}
                </p>
              )}
            </Show>
            <Show when={session()} keyed>
              {(active) => (
                <ScreenSessionBar
                  session={active}
                  stopping={state.stopping}
                  onCommand={submitSpoken}
                  onStop={stopSessionTask}
                  onClose={close}
                  onError={() => void resizeSession(false)}
                />
              )}
            </Show>
            <div class="screen-ask-compose" hidden={compact()}>
              <Show when={!chatting()}>
                <div
                  class="screen-ask-agent"
                  title={source().serverName}
                  inert={blocked()}
                  onFocusIn={(event) => {
                    if (!changedAgent || !event.currentTarget.contains(event.target)) return;
                    changedAgent = false;
                    focus();
                  }}
                >
                  <AgentSearchSelect
                    agents={source().agents}
                    agentId={state.agentId}
                    caption={source().serverId === LOCAL_SERVER_ID ? undefined : source().serverName}
                    label={t("agent.dock.changeChat")}
                    onChange={(agentId) => {
                      changedAgent = true;
                      setState((s) => {
                        s.agentId = agentId;
                        s.focus++;
                      });
                    }}
                  />
                </div>
              </Show>
              <AgentDockComposer
                actions={
                  <Show when={!chatting()}>
                    <Show when={!editing()}>
                      <IconButton
                        type="button"
                        label={t("agent.screenAsk.live.start")}
                        tooltip={t("agent.screenAsk.live.start")}
                        variant="ghost"
                        disabled={blocked()}
                        onClick={() => void startSession()}
                      >
                        <AudioLines aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        type="button"
                        label={t("agent.screenAsk.markup")}
                        variant="ghost"
                        disabled={blocked()}
                        onClick={() => setEditing(true)}
                      >
                        <Pencil aria-hidden="true" />
                      </IconButton>
                    </Show>
                    <IconButton
                      type="button"
                      label={t("agent.screenAsk.reselect")}
                      variant="ghost"
                      disabled={blocked()}
                      onClick={() => select(null)}
                    >
                      <Scan aria-hidden="true" />
                    </IconButton>
                  </Show>
                }
                chatId={state.agentId}
                agents={source().agents}
                draft={state.draft}
                placeholder={placeholder()}
                focusRequest={state.focus}
                sendShortcut={deviceSendShortcut()}
                sending={state.sending}
                disabled={state.sending || state.stopping}
                voice={dictation()}
                onDraftChange={setDraft}
                onSend={() => void submit(state.draft)}
              />
              <Show when={!chatting()}>
                <IconButton label={t("common.close")} variant="ghost" disabled={state.sending} onClick={close}>
                  <X aria-hidden="true" />
                </IconButton>
              </Show>
            </div>
          </section>
        )}
      </Show>
    </>
  );
}
