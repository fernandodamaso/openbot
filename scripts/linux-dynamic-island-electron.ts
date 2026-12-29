import { join } from "node:path";
import {
  type AgentDockInputRect,
  DEFAULT_DYNAMIC_ISLAND_PREFERENCE,
  type DynamicIslandAction,
  isDynamicIslandPresentation,
} from "@openbot/contracts/ipc";
import { translateFor } from "@openbot/i18n";
import { Effect, Schema } from "effect";
import { app, BrowserWindow, screen } from "electron";
import { DynamicIslandFailed, DynamicIslandWindowController } from "../src/main/dynamic-island-window";
import { registerIpcGroup } from "../src/main/ipc/define-ipc-group";
import { dynamicIslandIpcHandlers } from "../src/main/ipc/dynamic-island-handlers";
import { aboveAppsWindowKind, usesX11Windows } from "../src/main/linux-wayland-output";
import { createDynamicIslandWindow, loadDynamicIslandRenderer } from "../src/main/main-window";
import {
  aboveAppsWindows,
  answer,
  getMainWindow,
  rendererErrors,
  serveCommands,
  startApp,
  unhandled,
  watchRenderer,
} from "./linux-above-apps-electron";
import { readShape, SHAPE_BOUNDING, SHAPE_INPUT } from "./linux-x11-shape-reader";

const REFUSED_REQUEST_ID = "refused-request";
const actions: DynamicIslandAction[] = [];
const regions: { at: number; rects: AgentDockInputRect[] }[] = [];
const interactive: { at: number; interactive: boolean; keyboard: boolean }[] = [];

let controller: DynamicIslandWindowController;

const islandWindow = (): BrowserWindow | undefined => aboveAppsWindows()[0];

const CommandSchema = Schema.Union([
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("island") }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("stats") }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("shapes") }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("hideIdleIsland") }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("publish"), presentation: Schema.Unknown }),
  Schema.Struct({
    id: Schema.Number,
    op: Schema.Literal("eval"),
    target: Schema.Literals(["island", "main"]),
    js: Schema.String,
  }),
]);
type Command = typeof CommandSchema.Type;
const decodeCommand = Schema.decodeUnknownSync(Schema.fromJsonString(CommandSchema));

async function run(command: Command): Promise<void> {
  switch (command.op) {
    case "island": {
      const window = islandWindow();
      answer(
        command.id,
        window && {
          bounds: window.getBounds(),
          workArea: screen.getPrimaryDisplay().workArea,
          xid: window.getNativeWindowHandle().readUInt32LE(0),
          visible: window.isVisible(),
          allWorkspaces: window.isVisibleOnAllWorkspaces(),
          mainPid: process.pid,
        },
      );
      return;
    }
    case "shapes": {
      const window = islandWindow();
      if (!window) throw new Error("No island window.");
      const xid = window.getNativeWindowHandle().readUInt32LE(0);
      answer(command.id, { bounding: readShape(xid, SHAPE_BOUNDING), input: readShape(xid, SHAPE_INPUT) });
      return;
    }
    case "hideIdleIsland":
      await Effect.runPromise(controller.setPreference({ ...controller.preference, idleVisible: false }));
      answer(command.id, null);
      return;
    case "publish":
      if (!isDynamicIslandPresentation(command.presentation)) throw new Error("The presentation is invalid.");
      controller.publish(command.presentation);
      answer(command.id, null);
      return;
    case "eval": {
      const window = command.target === "island" ? islandWindow() : getMainWindow();
      if (!window) throw new Error(`No ${command.target} window.`);
      answer(command.id, await window.webContents.executeJavaScript(command.js, true));
      return;
    }
    case "stats":
      answer(command.id, {
        actions,
        regions,
        interactive,
        rendererErrors,
        unhandled: [...unhandled],
        x11: usesX11Windows(),
        aboveAppsWindows: aboveAppsWindows().length,
      });
      return;
  }
}

startApp("<p style='margin:120px 40px'>Window under the Dynamic Island</p>", async () => {
  controller = new DynamicIslandWindowController({
    windowKind: aboveAppsWindowKind(process.env.OPENBOT_E2E_SERVER === "1"),
    preferencePath: join(app.getPath("userData"), "dynamic-island-preference.json"),
    defaultPreference: DEFAULT_DYNAMIC_ISLAND_PREFERENCE,
    createWindow: (bounds) => watchRenderer(createDynamicIslandWindow(bounds, translateFor("en"))),
    loadWindow: (window, display, notch) => loadDynamicIslandRenderer(window, display, "production", notch),
    getDisplays: () => screen.getAllDisplays(),
    getPrimaryDisplay: () => screen.getPrimaryDisplay(),
    getCursorScreenPoint: () => screen.getCursorScreenPoint(),
    getMainWindow,
    getFocusedWindow: () => BrowserWindow.getFocusedWindow(),
    presentMainWindow: () => undefined,
    performHaptic: () => undefined,
    performCriticalAction: (action) =>
      action.type === "answer-prompt" && action.requestId === REFUSED_REQUEST_ID
        ? Effect.fail(new DynamicIslandFailed({ cause: new Error("The server is offline.") }))
        : Effect.void,
  });
  const handlers = dynamicIslandIpcHandlers({
    dynamicIsland: {
      get mainRendererIds() {
        return controller.mainRendererIds;
      },
      get overlayRendererIds() {
        return controller.overlayRendererIds;
      },
      get preference() {
        return controller.preference;
      },
      get presentation() {
        return controller.presentation;
      },
      get builtInDisplayGeometry() {
        return controller.builtInDisplayGeometry;
      },
      setPreference: (preference) => controller.setPreference(preference),
      publish: (presentation) => controller.publish(presentation),
      performAction: (action) => {
        actions.push(action);
        return controller.performAction(action);
      },
      performHaptic: () => controller.performHaptic(),
      setInteractive: (rendererId, state, keyboard) => {
        interactive.push({ at: Date.now(), interactive: state, keyboard: keyboard ?? false });
        controller.setInteractive(rendererId, state, keyboard);
      },
      setInputRegion: (rendererId, rects) => {
        regions.push({ at: Date.now(), rects });
        controller.setInputRegion(rendererId, rects);
      },
      getLayout: (rendererId) => controller.getLayout(rendererId),
      drag: (rendererId, input) => controller.drag(rendererId, input),
    },
    chatRendererIds: () => new Set(),
    setXWayland: () => Effect.void,
    keepXWayland: () => Effect.void,
  });
  registerIpcGroup("dynamicIsland", handlers.dynamicIsland);
  await Effect.runPromise(controller.initialize());
  await Effect.runPromise(controller.reconcileWindow());
  serveCommands(decodeCommand, run);
});
