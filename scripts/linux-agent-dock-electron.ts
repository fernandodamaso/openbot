import type { AgentDockAgent, AgentDockInputRect, AgentDockPresentation } from "@openbot/contracts/ipc";
import { translateFor } from "@openbot/i18n";
import { Effect, Schema } from "effect";
import { type BrowserWindow, screen } from "electron";
import { AgentDockWindowController } from "../src/main/agent-dock-window";
import { agentDockIpcHandlers } from "../src/main/ipc/agent-dock-handlers";
import { registerIpcGroup } from "../src/main/ipc/define-ipc-group";
import { aboveAppsWindowKind, usesX11Windows } from "../src/main/linux-wayland-output";
import { createAgentDockWindow, loadAgentDockRenderer } from "../src/main/main-window";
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

function agent(id: string, name: string): AgentDockAgent {
  return {
    id,
    name,
    title: "Agent",
    description: "",
    avatarSeed: id,
    avatarHue: null,
    avatarColor: null,
    avatarUrl: null,
  };
}

const AGENTS = [agent("agent-1", "Ada"), agent("agent-2", "Grace"), agent("agent-3", "Linus")];
const CHART_REPLY = [
  "```chart",
  "type: bar",
  "title: Dock chart",
  "unit: tasks",
  "Day,Done",
  "Mon,3",
  "Tue,5",
  "```",
].join("\n");
const PRESENTATION: AgentDockPresentation = {
  serverId: "local",
  display: { kind: "primary" },
  edge: "right",
  autoHide: false,
  edgeStrip: false,
  sizePercent: 100,
  offsets: [],
  seats: AGENTS.map((item) => ({ kind: "agent", agent: item, mood: "idle", state: null, temporary: false })),
  available: [],
  availableChannels: [],
  agents: AGENTS,
  chats: AGENTS.map((item) => ({
    seat: { kind: "agent", id: item.id },
    messages: [
      {
        id: `${item.id}-m1`,
        author: "agent",
        senderAgentId: item.id,
        senderMember: null,
        kind: "text",
        body: `Hello from ${item.name}.`,
        attachments: [],
      },
      {
        id: `${item.id}-m2`,
        author: "agent",
        senderAgentId: item.id,
        senderMember: null,
        kind: "text",
        body: CHART_REPLY,
        attachments: [],
      },
    ],
    working: false,
    wait: null,
    approval: null,
    prompt: null,
    takeover: null,
    usageLimit: null,
  })),
  results: [],
};

const sent: string[] = [];
const regions: { at: number; rects: AgentDockInputRect[] }[] = [];

let controller: AgentDockWindowController;

const dockWindow = (): BrowserWindow | undefined => aboveAppsWindows()[0];

const CommandSchema = Schema.Union([
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("dock") }),
  Schema.Struct({ id: Schema.Number, op: Schema.Literal("stats") }),
  Schema.Struct({
    id: Schema.Number,
    op: Schema.Literal("eval"),
    target: Schema.Literals(["dock", "main"]),
    js: Schema.String,
  }),
]);
type Command = typeof CommandSchema.Type;
const decodeCommand = Schema.decodeUnknownSync(Schema.fromJsonString(CommandSchema));

async function run(command: Command): Promise<void> {
  switch (command.op) {
    case "dock": {
      const window = dockWindow();
      const xid = window?.getNativeWindowHandle().readUInt32LE(0) ?? 0;
      answer(
        command.id,
        window && {
          bounds: window.getBounds(),
          xid,
          visible: window.isVisible(),
          allWorkspaces: window.isVisibleOnAllWorkspaces(),
          mainPid: process.pid,
          boundingShape: readShape(xid, SHAPE_BOUNDING),
          inputShape: readShape(xid, SHAPE_INPUT),
        },
      );
      return;
    }
    case "eval": {
      const window = command.target === "dock" ? dockWindow() : getMainWindow();
      if (!window) throw new Error(`No ${command.target} window.`);
      answer(command.id, await window.webContents.executeJavaScript(command.js, true));
      return;
    }
    case "stats":
      answer(command.id, {
        sent,
        regions,
        rendererErrors,
        unhandled: [...unhandled],
        x11: usesX11Windows(),
        aboveAppsWindows: aboveAppsWindows().length,
      });
      return;
  }
}

startApp("<p style='margin:40px'>Window under the dock</p>", async () => {
  controller = new AgentDockWindowController({
    windowKind: aboveAppsWindowKind(process.env.OPENBOT_E2E_SERVER === "1"),
    fitWindow: false,
    createWindow: (bounds) => watchRenderer(createAgentDockWindow(bounds, translateFor("en"))),
    loadWindow: (window) => loadAgentDockRenderer(window, false),
    screen,
    getMainWindow,
    presentMainWindow: () => undefined,
    sendMessage: (action) =>
      Effect.sync(() => {
        sent.push(action.text);
      }),
  });
  const handlers = agentDockIpcHandlers({
    agentDock: {
      get mainRendererIds() {
        return controller.mainRendererIds;
      },
      get dockRendererIds() {
        return controller.dockRendererIds;
      },
      get presentation() {
        return controller.presentation;
      },
      publish: (presentation) => controller.publish(presentation),
      performAction: (rendererId, action) => controller.performAction(rendererId, action),
      setInteractive: (rendererId, input) => controller.setInteractive(rendererId, input),
      setInputRegion: (rendererId, rects) => {
        regions.push({ at: Date.now(), rects });
        controller.setInputRegion(rendererId, rects);
      },
      setExtent: (rendererId, extent) => controller.setExtent(rendererId, extent),
      listDisplays: () => controller.listDisplays(),
      drag: (rendererId, phase) => controller.drag(rendererId, phase),
    },
    setXWayland: () => Effect.void,
  });
  registerIpcGroup("agentDock", handlers.agentDock);
  await Effect.runPromise(controller.publish(PRESENTATION));
  serveCommands(decodeCommand, run);
});
