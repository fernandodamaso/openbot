import { type WebContents, webFrameMain } from "electron";

const CHROMIUM_PDF_VIEWER_PAGE = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html";
const FIT_DIALOG_SCRIPT = `document.documentElement.style.setProperty("--cr-dialog-width", "min(512px, calc(100vw - 32px))")`;

export function fitPdfPasswordPrompt(contents: WebContents): void {
  contents.on("did-frame-finish-load", (_event, isMainFrame, processId, routingId) => {
    if (isMainFrame) return;
    const frame = webFrameMain.fromId(processId, routingId);
    if (frame?.url !== CHROMIUM_PDF_VIEWER_PAGE) return;
    void frame.executeJavaScript(FIT_DIALOG_SCRIPT).catch(() => undefined);
  });
}
