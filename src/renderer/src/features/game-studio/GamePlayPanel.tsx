import {
  type GameProblem,
  GODOT_PROJECT_FILE,
  STUDIO_IDEAS_FILE,
  THREE_GAME_FILE,
} from "@openbot/contracts/game-studio";
import type { ServerSummary, WorkspaceDirectoryEntry } from "@openbot/contracts/ipc";
import type { AgentMessage } from "@openbot/ui/data";
import type { ChatVisualPick } from "@openbot/ui/features/conversation/ChatVisual";
import {
  type GamePhase,
  GamePlayer,
  type GamePreview,
  type GameScreenAction,
} from "@openbot/ui/features/game-studio/GamePlayer";
import { quotedAppText } from "@openbot/ui/features/game-studio/pointed-request";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, onSettled, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { createScopeGuard } from "../../scope-lifetime";
import { isChatVisualAppShortcut } from "../conversation/chat-visual-shortcuts";
import { previewPageOwner, releaseFilePreviewPage } from "../conversation/conversation-port";
import { type ConversationRuntime, conversationRuntime } from "../conversation/conversation-runtime";
import { trackedStudioAction } from "./game-studio-analytics";
import { gameSource, previewWebGame, readStudioIdeas } from "./game-studio-port";
import { createStudioAppData, type StudioAppRequest } from "./studio-app-data";
import type { GameWindowPort } from "./studio-project-port";

const LISTING_INTERVAL = 3_000;
const LISTINGS_AFTER_TURN = 10;

export function GamePlayPanel(props: {
  projectId: string;
  revision: number;
  alwaysOpen?: boolean | undefined;
  downloading: number | null;
  building: boolean;
  problem: GameProblem | undefined;
  active: boolean;
  name: string;
  serverId: string;
  serverKind: ServerSummary["kind"];
  runtime?: ConversationRuntime | undefined;
  messages: readonly AgentMessage[];
  loaded: boolean;
  unreachable?: boolean | undefined;
  onReconnect?: (() => void) | undefined;
  working: boolean;
  started: boolean;
  gameWindow?: GameWindowPort | undefined;
  onData: StudioAppRequest;
  onPick?: ((pick: ChatVisualPick) => void) | undefined;
  onAnswered?: (() => void) | undefined;
  onIdeas?: ((ideas: readonly string[]) => void) | undefined;
  screenAction?: GameScreenAction | undefined;
  onTesting?: (testing: boolean) => void;
  onGameFound?: (found: boolean) => void;
  onRunning?: (running: boolean) => void;
  onFirstApp?: () => void;
  onPlaying?: (revision: string) => void;
  playRequested?: boolean | undefined;
  onPlayRequested?: () => void;
  hideRequested?: boolean | undefined;
  onHideRequested?: () => void;
  canSend: boolean;
  onAsk: (request: string) => void;
  onBuild: (() => void) | undefined;
}) {
  const { t } = useText();
  const { agentId, serverId, runtime } = untrack(() => ({
    agentId: props.projectId,
    serverId: props.serverId,
    runtime: conversationRuntime(props),
  }));
  const mounted = createScopeGuard();
  const data = createStudioAppData(
    (input) => props.onData(input),
    { serverId, agentId },
    (problem) =>
      actionToast.error(t(problem === "full" ? "app.gameStudio.dataFull" : "app.gameStudio.dataFailed"), {
        id: `studio-data-${serverId}-${agentId}`,
      }),
  );
  const ownPage = previewPageOwner();
  const [entries, setEntries] = createSignal<WorkspaceDirectoryEntry[]>();
  const [readFailed, setReadFailed] = createSignal(false);
  const [reload, setReload] = createSignal(0);
  const [page, setPage] = createSignal<GamePreview>();
  const [opening, setOpening] = createSignal(false);
  const [replaying, setReplaying] = createSignal(false);
  const [failure, setFailure] = createSignal<"failed" | "offline">();
  const [pageError, setPageError] = createSignal<string | null>();
  const [picking, setPicking] = createSignal(false);
  const [fixing, setFixing] = createSignal<{ revision: string; started: boolean }>();
  const source = createMemo(() => gameSource(entries() ?? [], props.messages));
  const inWindow = createMemo(() => props.gameWindow?.isOpen(agentId) === true);
  const working = createMemo(() => props.working);
  const shown = createMemo(() => props.active && props.loaded);
  const hasFile = (name: string) => entries()?.some((entry) => entry.name === name) === true;
  const hasProject = createMemo(() => hasFile(GODOT_PROJECT_FILE));
  const isBuilt = createMemo(() => hasProject() || hasFile(THREE_GAME_FILE));
  const preparing = createMemo(() => props.building || (props.downloading !== null && hasProject()));
  const problem = createMemo(() => (props.working || preparing() || !isBuilt() ? undefined : props.problem));
  const refresh = () => setReload((tick) => tick + 1);
  const [before, setBefore] = createSignal<string | null>(null);
  let previewRequest = 0;
  let loadedRevision = 0;
  let laterListings = 0;
  let replayId = 0;

  createEffect(
    () => ({ busy: working(), loaded: shown(), tick: reload(), revision: props.revision }),
    ({ busy, loaded, revision }) => {
      if (!loaded) return;
      if (revision !== loadedRevision) {
        if (untrack(() => !props.alwaysOpen && (page() || opening()))) setReplaying(true);
        replayId++;
        stopWeb();
      }
      let stale = false;
      let timer: ReturnType<typeof setTimeout>;
      const read = async () => {
        try {
          const listing = await runtime.agent.listWorkspaceDirectory({ agentId, path: "." }, serverId);
          if (stale) return;
          setEntries(listing.entries);
          setReadFailed(false);
          if (revision !== loadedRevision) {
            loadedRevision = revision;
            const restored = gameSource(listing.entries, props.messages);
            const ticket = replayId;
            if ((props.alwaysOpen || replaying()) && !inWindow() && restored && !restored.attachment)
              await play(restored);
            if (mounted() && ticket === replayId) setReplaying(false);
          }
        } catch {
          if (!stale) {
            setReadFailed(true);
            setReplaying(false);
          }
        }
        if (stale) return;
        laterListings = busy ? LISTINGS_AFTER_TURN : laterListings - 1;
        if (laterListings > 0) timer = setTimeout(read, LISTING_INTERVAL);
      };
      void read();
      return () => {
        stale = true;
        clearTimeout(timer);
      };
    },
  );
  createEffect(
    () => props.building,
    (building) => {
      if (!building) refresh();
    },
    { defer: true },
  );
  createEffect(inWindow, (away) => {
    if (away) hide();
  });
  createEffect(
    working,
    (busy) => {
      setFailure(undefined);
      if (busy) setFixing((fix) => (fix?.started ? undefined : fix && { ...fix, started: true }));
    },
    { defer: true },
  );
  const watching = createMemo(() => working() && entries() !== undefined);
  createEffect(watching, (value) => {
    setBefore(value ? (untrack(source)?.revision ?? "") : null);
  });
  let buildChecked = false;
  createEffect(
    () => ({ busy: working(), idle: shown() && hasProject() }),
    ({ busy, idle }) => {
      if (buildChecked || !(busy || idle)) return;
      buildChecked = true;
      if (!busy) untrack(() => props.onBuild?.());
    },
  );
  createEffect(
    () => props.active && problem() === "offline",
    (offline) => {
      if (!offline) return;
      const online = () => props.onBuild?.();
      window.addEventListener("online", online);
      return () => window.removeEventListener("online", online);
    },
  );
  const testing = createMemo(() => {
    const revision = source()?.revision;
    return working() && before() !== null && revision !== undefined && revision !== before();
  });
  createEffect(testing, (value) => {
    props.onTesting?.(value);
  });
  const firstTurn = createMemo(() => working() && !props.started);
  let firstFound = false;
  createEffect(
    () => firstTurn() && testing() && before() === "",
    (first) => {
      if (!first || firstFound) return;
      firstFound = true;
      props.onFirstApp?.();
    },
  );
  let openedFirst = false;
  createEffect(
    () => firstTurn() && testing() && shown() && !inWindow() && !page(),
    (first) => {
      if (!first || openedFirst) return;
      openedFirst = true;
      void play();
    },
  );
  const ideasFile = createMemo(() => {
    const entry = entries()?.find((item) => item.name === STUDIO_IDEAS_FILE && item.kind === "file");
    return entry && !working() ? [entry.modifiedAt, entry.size].join("/") : undefined;
  });
  createEffect(ideasFile, (revision) => {
    if (revision === undefined || !props.onIdeas) return;
    void readStudioIdeas(runtime, agentId, serverId).then((ideas) => {
      if (mounted()) props.onIdeas?.(ideas);
    });
  });
  const found = createMemo(() => (entries() ? source() !== undefined : undefined));
  createEffect(found, (value) => {
    if (value !== undefined) props.onGameFound?.(value);
  });

  const playingRevision = createMemo(() => page()?.revision);
  createEffect(playingRevision, (value) => {
    if (value !== undefined) props.onPlaying?.(value);
  });

  function stopWeb() {
    previewRequest++;
    setPageError(undefined);
    setPicking(false);
    ownPage();
    setPage(undefined);
    setFailure(undefined);
    setOpening(false);
  }

  function hide() {
    setReplaying(false);
    stopWeb();
  }

  async function play(current = source()): Promise<"broken" | "offline" | undefined> {
    if (!current) {
      if (props.unreachable) props.onReconnect?.();
      refresh();
      return;
    }
    const request = ++previewRequest;
    const replacing = page() !== undefined;
    setOpening(true);
    setFailure(undefined);
    try {
      const reading = replacing ? undefined : data.read();
      reading?.catch(() => undefined);
      const preview = await previewWebGame(runtime, agentId, serverId, current);
      const saved = await (reading ?? data.read()).catch((error) => {
        releaseFilePreviewPage(preview?.owned);
        throw error;
      });
      if (!mounted() || request !== previewRequest) {
        releaseFilePreviewPage(preview?.owned);
        return;
      }
      if (!preview) {
        setFailure("failed");
        return "broken";
      }
      ownPage(preview.owned);
      setPageError(undefined);
      setPage({ ...preview, saved });
    } catch {
      if (mounted() && request === previewRequest) setFailure("offline");
      return "offline";
    } finally {
      if (mounted() && request === previewRequest) setOpening(false);
    }
  }

  function playInPage() {
    return source()
      ? trackedStudioAction(
          "play",
          props.serverKind,
          () => play(),
          (problem) => problem,
        )
      : play();
  }

  async function openWindow(gameWindow: GameWindowPort, open = () => gameWindow.open(agentId)) {
    hide();
    try {
      await open();
    } catch {
      actionToast.error(t("app.error.actionFailed"));
    }
  }

  function playNow() {
    const { gameWindow } = props;
    const current = phase();
    if (gameWindow && current === "window") return openWindow(gameWindow);
    if (gameWindow && current === "windowUpdated")
      return openWindow(gameWindow, () =>
        trackedStudioAction("play", props.serverKind, async () => {
          gameWindow.reload(agentId);
          await gameWindow.open(agentId);
        }),
      );
    return playInPage();
  }

  function screenAction(): GameScreenAction | undefined {
    const { gameWindow } = props;
    return gameWindow ? { kind: "window", run: () => void openWindow(gameWindow) } : props.screenAction;
  }

  createEffect(picking, (on) => {
    if (!on) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPicking(false);
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  });

  onSettled(() => {
    const focus = () => {
      if (props.active && !opening() && !page()) refresh();
    };
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("focus", focus);
      ownPage();
    };
  });

  const phase = createMemo<GamePhase>(() => {
    const current = source();
    if (inWindow()) {
      const shown = props.gameWindow?.playing(agentId);
      const updated = !props.working && !!current && shown !== undefined && shown !== current.revision;
      return updated ? "windowUpdated" : "window";
    }
    const playing = page();
    if (!playing && props.downloading !== null && hasProject()) return "making";
    if (props.working || (preparing() && !current)) {
      const changed = !!current && !!playing && current.revision !== playing.revision;
      if (playing) return firstTurn() && changed ? "updated" : "playing";
      return (firstTurn() ? undefined : failure()) ?? (current ? "ready" : "making");
    }
    const failed = failure();
    if (failed) return failed;
    if (playing) return current && current.revision !== playing.revision ? "updated" : "playing";
    if (current) return "ready";
    if (readFailed() || props.unreachable) return "offline";
    if (problem()) return problem() === "broken" ? "failed" : "blocked";
    return entries() ? "empty" : "loading";
  });
  const running = createMemo(() => replaying() || phase() === "playing" || phase() === "updated");
  createEffect(running, (value) => {
    props.onRunning?.(value);
  });
  createEffect(
    () => phase() === "updated" && !working() && page()?.revision === fixing()?.revision,
    (fixed) => {
      if (!fixed) return;
      setFixing(undefined);
      void play();
    },
  );
  const appKnown = () => inWindow() || entries() !== undefined || readFailed();
  createEffect(
    () => (phase() !== "loading" && appKnown() && props.playRequested ? phase() : undefined),
    (reached) => {
      if (!reached) return;
      props.onPlayRequested?.();
      if (reached === "ready" || reached === "window" || reached === "windowUpdated") void playNow();
    },
  );
  createEffect(
    () => props.hideRequested,
    (requested) => {
      if (!requested) return;
      props.onHideRequested?.();
      hide();
    },
  );
  const canAsk = () => !props.working && props.canSend;
  const ask = (request: string) => {
    if (canAsk()) props.onAsk(request);
  };
  return (
    <GamePlayer
      name={props.name}
      phase={phase()}
      preview={page()}
      downloading={props.downloading}
      pending={opening() || replaying()}
      improving={firstTurn()}
      onSave={data.save}
      onAnswer={(form, fields) => void data.answer(form, fields).then(() => props.onAnswered?.())}
      pageBroken={!props.working && !!pageError()}
      onPageError={(text) => setPageError((current) => (current === undefined ? text : current))}
      onDismissPage={() => setPageError(null)}
      onFixPage={() => {
        const error = pageError();
        const revision = page()?.revision;
        if (!error || !canAsk()) return;
        setPageError(null);
        if (revision !== undefined) setFixing({ revision, started: false });
        props.onAsk(t("app.gameStudio.playBrokenPrompt", { error: quotedAppText(error) }));
      }}
      picking={picking()}
      onPickingChange={props.onPick ? setPicking : undefined}
      onPick={(pick) => {
        setPicking(false);
        props.onPick?.(pick);
      }}
      problem={problem()}
      canAsk={canAsk()}
      onFix={() =>
        ask(t(source() && problem() === "broken" ? "app.gameStudio.changeBrokenPrompt" : "app.gameStudio.issuePrompt"))
      }
      onKeepGoing={ask}
      onRetryBuild={() => props.onBuild?.()}
      screenAction={screenAction()}
      onPlay={() => void playNow()}
      onHide={props.alwaysOpen ? undefined : hide}
      onOpenLink={(url) => void runtime.openUrl(url).catch(() => actionToast.error(t("app.error.actionFailed")))}
      isAppShortcut={isChatVisualAppShortcut}
    />
  );
}
