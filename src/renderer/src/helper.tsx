import { installPointerFocusGuard } from "@openbot/ui/pointer-focus";
import { render } from "@solidjs/web";
import { syncAppearance, syncAppFonts } from "./sync-appearance";
import "./dev-worktree";
import { markSoftwareRendering } from "./software-rendering";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Renderer root element was not found.");
}

installPointerFocusGuard();
markSoftwareRendering();

const query = new URLSearchParams(window.location.search);
const surface = query.get("surface");
if (surface) document.documentElement.dataset.surface = surface;
if (surface === "dynamic-island") syncAppFonts();
else syncAppearance({ sweep: false });
if (surface === "screen-ink") {
  const { ScreenInkSurface } = await import("./features/screen-ask/ScreenInkSurface");
  render(() => <ScreenInkSurface />, root);
} else {
  const { renderHelperSurface } = await import("./helper-ui");
  await renderHelperSurface(root, query, surface);
}
