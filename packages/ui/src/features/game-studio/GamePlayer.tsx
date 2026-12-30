import type { GameProblem } from "@openbot/contracts/game-studio";
import type { StudioAnswerFields, StudioAppPatch } from "@openbot/contracts/studio-apps";
import {
  AppWindow,
  Button,
  IconButton,
  Maximize2,
  Minimize2,
  MousePointerClick,
  PanelRight,
  Play,
  Progress,
  RotateCcw,
  UsersRound,
  X,
} from "@openbot/ui";
import { Dynamic, Portal } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Show, useContext } from "solid-js";
import appWindow from "../../assets/game-studio/app-window.webp";
import { useText } from "../../text";
import type { ChatVisualPick } from "../conversation/ChatVisual";
import { GameStage } from "./GameStage";
import { GameActionsSlot, GameStatusSlot } from "./game-actions-slot";
import { UNFINISHED_IDEA } from "./starters";

export type GamePhase =
  | "loading"
  | "empty"
  | "making"
  | "ready"
  | "failed"
  | "blocked"
  | "offline"
  | "playing"
  | "updated"
  | "window"
  | "windowUpdated";

export interface GamePreview {
  revision: string;
  src?: string;
  html?: string;
  saved?: Record<string, string> | undefined;
}

export interface GameScreenAction {
  kind: keyof typeof SCREEN_ACTIONS;
  run: () => void;
}

const SCREEN_ACTIONS = {
  window: { label: "conversation.sidePanel.openWindow", icon: AppWindow },
  fullScreen: { label: "chat.visual.fullScreen", icon: Maximize2 },
  exitFullScreen: { label: "chat.visual.exitFullScreen", icon: Minimize2 },
} as const;

const COVER_TEXT = {
  loading: "common.loading",
  empty: "app.gameStudio.idle",
  making: "app.gameStudio.idle",
  failed: "app.gameStudio.webFailed",
  offline: "app.gameStudio.webFailed",
} as const;

const OPEN_TEXT = {
  ready: "app.gameStudio.play",
  window: "app.gameStudio.showPreview",
  windowUpdated: "app.gameStudio.playNew",
} as const;

const PROBLEM_TEXT = {
  offline: "app.gameStudio.toolsOffline",
  space: "app.gameStudio.computerFull",
  broken: "app.gameStudio.gameBroken",
} as const satisfies Record<GameProblem, string>;

const LOADING_DELAY_MS = 400;

export function GamePlayer(props: {
  name: string;
  phase: GamePhase;
  preview: GamePreview | undefined;
  pending: boolean;
  improving?: boolean | undefined;
  downloading?: number | null | undefined;
  problem?: GameProblem | undefined;
  canAsk: boolean;
  onFix: () => void;
  pageBroken?: boolean | undefined;
  onFixPage?: (() => void) | undefined;
  onDismissPage?: (() => void) | undefined;
  onPageError?: ((text: string) => void) | undefined;
  onSave?: ((patch: StudioAppPatch) => void) | undefined;
  onAnswer?: ((form: string, fields: StudioAnswerFields) => void) | undefined;
  picking?: boolean | undefined;
  onPickingChange?: ((picking: boolean) => void) | undefined;
  onPick?: ((pick: ChatVisualPick) => void) | undefined;
  onKeepGoing: (request: string) => void;
  onRetryBuild: () => void;
  screenAction?: GameScreenAction | undefined;
  onPlay: () => void;
  onHide?: (() => void) | undefined;
  onOpenLink: (url: string) => void;
  isAppShortcut: (event: KeyboardEvent) => boolean;
}) {
  const { t } = useText();
  const actionsSlot = useContext(GameActionsSlot);
  const statusSlot = useContext(GameStatusSlot);
  const [forPeople, setForPeople] = createSignal(false);
  const [pair, setPair] = createSignal(false);
  let enterFullscreen: (() => void) | undefined;
  const screenAction = (): GameScreenAction =>
    props.screenAction ?? { kind: "fullScreen", run: () => enterFullscreen?.() };
  const inWindow = () => props.phase === "window" || props.phase === "windowUpdated";
  const running = () => (props.phase === "playing" || props.phase === "updated" ? props.preview : undefined);
  const runningRevision = createMemo(() => running()?.revision);
  createEffect(runningRevision, () => {
    setForPeople(false);
  });
  const downloading = () => (props.phase === "making" ? (props.downloading ?? undefined) : undefined);
  const coverText = () => {
    const { phase, problem } = props;
    if (downloading() !== undefined) return t("app.gameStudio.engineLoading");
    if (phase === "ready" || phase === "playing" || phase === "updated") return undefined;
    if (phase === "window" || phase === "windowUpdated") return undefined;
    if (phase === "blocked" || (phase === "failed" && problem)) return t(PROBLEM_TEXT[problem ?? "offline"]);
    return t(COVER_TEXT[phase]);
  };
  const noticeText = () => {
    const { phase, problem } = props;
    if (!problem || !(phase === "ready" || phase === "playing" || inWindow())) return undefined;
    return t(problem === "broken" ? "app.gameStudio.changeBroken" : PROBLEM_TEXT[problem]);
  };
  const statusText = () => {
    const { phase } = props;
    if (running()) return undefined;
    if (downloading() !== undefined || phase === "failed" || phase === "blocked" || phase === "offline")
      return coverText();
    return noticeText();
  };
  const openText = () => {
    const { phase } = props;
    return phase === "ready" || phase === "window" || phase === "windowUpdated" ? t(OPEN_TEXT[phase]) : undefined;
  };
  const [slow, setSlow] = createSignal(false);
  createEffect(
    () => props.pending,
    (pending) => {
      if (!pending) return;
      const timer = setTimeout(() => setSlow(true), LOADING_DELAY_MS);
      return () => {
        clearTimeout(timer);
        setSlow(false);
      };
    },
  );
  const OpenButton = (button: { label: string; size?: "lg" }) => (
    <Button
      type="button"
      size={button.size}
      class="game-player-play"
      disabled={props.pending}
      loading={slow()}
      loadingLabel={t("common.loading")}
      aria-busy="false"
      onClick={props.onPlay}
    >
      <Play aria-hidden="true" />
      {button.label}
    </Button>
  );
  const Download = () => (
    <Progress
      class="studio-cover-progress"
      aria-label={t("app.gameStudio.engineLoading")}
      minValue={0}
      maxValue={1}
      value={downloading() ?? 0}
    />
  );
  const Reopen = () => (
    <Button type="button" disabled={props.pending} onClick={props.onPlay}>
      {t("common.retry")}
    </Button>
  );
  const Repair = () => (
    <Show
      when={props.problem ? props.problem === "broken" : props.phase === "failed"}
      fallback={
        <Button type="button" variant="secondary" onClick={props.onRetryBuild}>
          {t("common.retry")}
        </Button>
      }
    >
      <Button type="button" variant="default" disabled={!props.canAsk} onClick={props.onFix}>
        {t("app.gameStudio.issue")}
      </Button>
    </Show>
  );
  const PageNotice = () => (
    <Show when={props.pageBroken && props.phase === "playing"}>
      <div class="game-player-notice">
        <p>{t("app.gameStudio.playBroken")}</p>
        <Button type="button" variant="default" disabled={!props.canAsk} onClick={props.onFixPage}>
          {t("app.gameStudio.issue")}
        </Button>
        <IconButton type="button" variant="ghost" label={t("common.close")} onClick={() => props.onDismissPage?.()}>
          <X aria-hidden="true" />
        </IconButton>
      </div>
    </Show>
  );
  const Notice = () => (
    <Show when={noticeText()} fallback={<PageNotice />}>
      {(text) => (
        <div class="game-player-notice">
          <p>{text()}</p>
          <Repair />
        </div>
      )}
    </Show>
  );
  const HeaderOpen = () => (
    <Show when={actionsSlot()} keyed>
      {(slot) => (
        <Portal mount={slot}>
          <Show when={openText()}>
            {(label) => (
              <Button
                type="button"
                size="sm"
                class="studio-open-button"
                aria-label={label()}
                disabled={props.pending}
                loading={slow()}
                loadingLabel={t("common.loading")}
                aria-busy="false"
                onClick={props.onPlay}
              >
                <Play aria-hidden="true" />
                <span>{label()}</span>
              </Button>
            )}
          </Show>
        </Portal>
      )}
    </Show>
  );
  const ChatStatus = () => (
    <Show when={statusSlot()} keyed>
      {(slot) => (
        <Portal mount={slot}>
          <Show when={statusText()}>
            {(text) => (
              <div class="game-player-notice">
                <p>{text()}</p>
                <Show when={downloading() === undefined} fallback={<Download />}>
                  <Show when={props.phase !== "offline"} fallback={<Reopen />}>
                    <Repair />
                  </Show>
                </Show>
              </div>
            )}
          </Show>
        </Portal>
      )}
    </Show>
  );
  return (
    <section class="game-player" aria-label={t("app.rail.gameStudio")} data-phase={props.phase}>
      <Show
        when={running()}
        keyed
        fallback={
          <Show when={!props.onHide}>
            <div class="studio-cover">
              <img src={appWindow} alt="" draggable={false} />
              <div class="studio-cover-status" role="status">
                <Show when={coverText()}>{(text) => <p>{text()}</p>}</Show>
                <Show when={props.phase === "making"}>
                  <Show when={downloading() !== undefined}>
                    <Download />
                  </Show>
                  <p class="studio-cover-note">
                    {t(downloading() === undefined ? "app.gameStudio.patience" : "app.gameStudio.engineOnce")}
                  </p>
                </Show>
                <Show when={props.phase === "ready"}>
                  <OpenButton size="lg" label={t("app.gameStudio.play")} />
                  <Show when={props.improving}>
                    <p class="studio-cover-note">{t("app.gameStudio.improving")}</p>
                  </Show>
                </Show>
                <Show when={props.phase === "failed" || props.phase === "blocked"}>
                  <Repair />
                </Show>
                <Show when={props.phase === "empty" && props.canAsk}>
                  <Button
                    type="button"
                    class="studio-cover-later"
                    onClick={() => props.onKeepGoing(t(UNFINISHED_IDEA))}
                  >
                    {t(UNFINISHED_IDEA)}
                  </Button>
                </Show>
                <Notice />
                <Show when={props.phase === "offline"}>
                  <Reopen />
                </Show>
              </div>
            </div>
          </Show>
        }
      >
        {(preview) => (
          <div class="game-player-stage">
            <GameStage
              name={props.name}
              page={preview}
              pair={pair() && forPeople()}
              fullscreenRef={(enter) => (enterFullscreen = enter)}
              onPeople={() => setForPeople(true)}
              onAnswer={props.onAnswer}
              onSave={props.onSave}
              onPageError={props.onPageError}
              picking={props.picking}
              onPick={props.onPick}
              onOpenLink={props.onOpenLink}
              isAppShortcut={props.isAppShortcut}
            />
            <Show when={actionsSlot()} keyed>
              {(slot) => (
                <Portal mount={slot}>
                  <Show when={forPeople()}>
                    <IconButton
                      type="button"
                      variant="ghost"
                      label={t("app.gameStudio.tryTogether")}
                      aria-pressed={pair() ? "true" : "false"}
                      onClick={() => setPair((value) => !value)}
                    >
                      <UsersRound aria-hidden="true" />
                    </IconButton>
                  </Show>
                  <Show when={props.onPickingChange}>
                    {(change) => (
                      <IconButton
                        type="button"
                        variant="ghost"
                        label={t("app.gameStudio.point")}
                        aria-pressed={props.picking ? "true" : "false"}
                        onClick={() => change()(!props.picking)}
                      >
                        <MousePointerClick aria-hidden="true" />
                      </IconButton>
                    )}
                  </Show>
                  <Show when={props.phase === "playing"}>
                    <IconButton
                      type="button"
                      variant="ghost"
                      label={t("app.gameStudio.restart")}
                      disabled={props.pending}
                      onClick={props.onPlay}
                    >
                      <RotateCcw aria-hidden="true" />
                    </IconButton>
                  </Show>
                  <IconButton
                    type="button"
                    variant="ghost"
                    label={t(SCREEN_ACTIONS[screenAction().kind].label)}
                    data-cuelume-open=""
                    onClick={() => screenAction().run()}
                  >
                    <Dynamic component={SCREEN_ACTIONS[screenAction().kind].icon} aria-hidden="true" />
                  </IconButton>
                  <Show when={props.onHide}>
                    {(hide) => (
                      <IconButton
                        type="button"
                        variant="ghost"
                        label={t("app.gameStudio.hidePreview")}
                        onClick={() => hide()()}
                      >
                        <PanelRight aria-hidden="true" />
                      </IconButton>
                    )}
                  </Show>
                </Portal>
              )}
            </Show>
          </div>
        )}
      </Show>
      <div class="game-player-update" role="status" data-pointing={props.picking ? "" : undefined}>
        <Show when={props.phase === "updated"}>
          <OpenButton label={t("app.gameStudio.playNew")} />
        </Show>
        <Show when={running()}>
          <Show when={props.picking} fallback={<Notice />}>
            <div class="game-player-notice">
              <p>{t("app.gameStudio.pointHint")}</p>
              <Button type="button" variant="secondary" onClick={() => props.onPickingChange?.(false)}>
                {t("common.cancel")}
              </Button>
            </div>
          </Show>
        </Show>
      </div>
      <Show when={props.onHide}>
        <HeaderOpen />
        <ChatStatus />
      </Show>
    </section>
  );
}
