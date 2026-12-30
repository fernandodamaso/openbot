import { Toaster } from "@openbot/ui";
import { installPointerFocusGuard } from "@openbot/ui/pointer-focus";
import { render } from "@solidjs/web";
import { Loading, lazy } from "solid-js";
import "./selection-copy";
import { App } from "./App";
import { startActionSounds } from "./action-sounds";
import { syncAppearance } from "./sync-appearance";
import "./dev-worktree";
import { createRemoteChatContent, RemoteChatContentProvider } from "./features/servers/remote-chat-content";
import { WindowBackdropBubbles } from "./features/window/backdrop-bubbles";
import { readAgentWindowTarget, readServerWindowTarget } from "./features/window/chat-window";
import { I18nProvider } from "./i18n-context";
import { syncWindowButtonsScale } from "./interface-size";
import { syncLogoColor } from "./logo-color";
import { startRendererTiming } from "./renderer-timing";
import "./styles/desktop.css";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Renderer root element was not found.");
}

performance.mark("openbot:renderer-start");
if (__OPENBOT_PERF_PROBES__) {
  const { installRendererPerfProbes } = await import("./perf-probes");
  installRendererPerfProbes();
}
installPointerFocusGuard();
syncAppearance({ windowGlass: true });
syncLogoColor();
syncWindowButtonsScale();
startActionSounds();
startRendererTiming();

const GameWindow = lazy(() =>
  import("./features/game-studio/GameWindow").then((module) => ({ default: module.GameWindow })),
);

const gameWindow = readAgentWindowTarget(window.location.search, "game");

render(
  () => (
    <RemoteChatContentProvider value={createRemoteChatContent(window.openbot.hostAdmin)}>
      {gameWindow ? (
        <I18nProvider waitForLanguage>
          <Loading>
            <GameWindow target={gameWindow} />
          </Loading>
          <Toaster />
        </I18nProvider>
      ) : (
        <WindowBackdropBubbles>
          <App
            chatWindow={readAgentWindowTarget(window.location.search, "chat")}
            emailWindow={readServerWindowTarget(window.location.search, "email")}
            dashboardWindow={readServerWindowTarget(window.location.search, "dashboard")}
          />
        </WindowBackdropBubbles>
      )}
    </RemoteChatContentProvider>
  ),
  root,
);
