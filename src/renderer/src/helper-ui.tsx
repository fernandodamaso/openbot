import { render } from "@solidjs/web";
import { ComputerUseHighlightSurface } from "./features/computer-use/ComputerUseHighlightSurface";
import { I18nProvider } from "./i18n-context";
import { syncLogoColor } from "./logo-color";
import "./styles/helper.css";

export async function renderHelperSurface(root: HTMLElement, query: URLSearchParams, surface: string | null) {
  syncLogoColor();
  if (surface === "computer-use-highlight") {
    render(
      () => (
        <I18nProvider waitForLanguage>
          <ComputerUseHighlightSurface />
        </I18nProvider>
      ),
      root,
    );
  } else if (surface === "screen-ask" || surface === "agent-dock") {
    const [{ ChatChartProvider }, panel] = await Promise.all([
      import("./features/conversation/chat-chart"),
      surface === "screen-ask"
        ? import("./features/screen-ask/ScreenAskSurface")
        : import("./features/agent-dock/AgentDockSurface"),
    ]);
    const Panel = "ScreenAskSurface" in panel ? panel.ScreenAskSurface : panel.AgentDockSurface;
    render(
      () => (
        <I18nProvider waitForLanguage>
          <ChatChartProvider>
            <Panel />
          </ChatChartProvider>
        </I18nProvider>
      ),
      root,
    );
  } else if (surface === "selection-speech") {
    const { SelectionSpeechPopup } = await import("./features/speech/SelectionSpeechPopup");
    render(
      () => (
        <I18nProvider waitForLanguage>
          <SelectionSpeechPopup />
        </I18nProvider>
      ),
      root,
    );
  } else if (surface === "wisper") {
    const { WisperSurface } = await import("./features/wisper/WisperSurface");
    render(
      () => (
        <I18nProvider waitForLanguage>
          <WisperSurface />
        </I18nProvider>
      ),
      root,
    );
  } else if (surface === "dynamic-island") {
    const { DynamicIslandSurface } = await import("./features/dynamic-island/DynamicIslandSurface");
    render(
      () => (
        <I18nProvider waitForLanguage>
          <DynamicIslandSurface />
        </I18nProvider>
      ),
      root,
    );
  } else if (surface === "browser-dock") {
    const { BrowserDockSurface } = await import("./features/browser/BrowserDockSurface");
    render(
      () => (
        <I18nProvider waitForLanguage>
          <BrowserDockSurface />
        </I18nProvider>
      ),
      root,
    );
  } else if (surface === "computer-use-permission-guide") {
    const { ComputerUsePermissionGuide } = await import("./features/computer-use/ComputerUsePermissionGuide");
    render(() => <ComputerUsePermissionGuide />, root);
  } else if (surface === "computer-use-permission-help") {
    const { ComputerUsePermissionHelp, permissionFromQuery } = await import(
      "./features/computer-use/ComputerUsePermissionHelp"
    );
    render(
      () => (
        <I18nProvider waitForLanguage>
          <ComputerUsePermissionHelp
            permission={permissionFromQuery(window.location.search)}
            sunshine={query.get("application") === "sunshine"}
            screenAsk={query.get("application") === "screen-ask"}
          />
        </I18nProvider>
      ),
      root,
    );
  } else {
    throw new Error(`Unknown helper surface: ${String(surface)}.`);
  }
}
