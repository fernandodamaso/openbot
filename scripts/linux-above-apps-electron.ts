import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { IPC_ENDPOINTS } from "@openbot/contracts/ipc";
import { app, BrowserWindow, ipcMain, screen } from "electron";

process.stdout.on("error", () => undefined);
process.stderr.on("error", () => undefined);

const RENDERER_ROOT = resolve(__dirname, "..", "renderer");
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

export const rendererErrors: string[] = [];
export const unhandled = new Set<string>();
let mainWindow: BrowserWindow | null = null;

export const getMainWindow = () => mainWindow;

export function aboveAppsWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((window) => window !== mainWindow && !window.isDestroyed());
}

function serveRenderer(): Promise<string> {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    const file = resolve(RENDERER_ROOT, `.${path}`);
    if (!file.startsWith(RENDERER_ROOT + sep) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(response);
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      done(`http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`);
    }),
  );
}

export function startApp(label: string, start: () => Promise<void>): void {
  void app
    .whenReady()
    .then(async () => {
      process.env.ELECTRON_RENDERER_URL = await serveRenderer();
      ipcMain.handle(IPC_ENDPOINTS.app.getAppLanguagePreference.channel, () => ({ language: "en" }));
      await openMainWindow(label);
      await start();
    })
    .catch((cause: unknown) => {
      process.stdout.write(`@@failed ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}\n`);
      app.exit(1);
    });
}

async function openMainWindow(label: string): Promise<void> {
  const primary = screen.getPrimaryDisplay();
  mainWindow = new BrowserWindow({ ...primary.bounds, frame: false, show: false, backgroundColor: "#3b4252" });
  await mainWindow.loadURL(
    `data:text/html,${encodeURIComponent(
      "<body style='margin:0;height:100vh;overflow:hidden;background:linear-gradient(135deg,#2e3440,#5e81ac);font:20px sans-serif;color:#eceff4'>" +
        label +
        "<script>window.clicks=[];addEventListener('mousedown',e=>clicks.push([e.screenX,e.screenY]))</script></body>",
    )}`,
  );
  mainWindow.showInactive();
}

export function watchRenderer(window: BrowserWindow): BrowserWindow {
  window.webContents.on("console-message", (details) => {
    if (details.level === "error") rendererErrors.push(details.message);
    const missing = /No handler registered for '([^']+)'/u.exec(details.message);
    if (missing?.[1]) unhandled.add(missing[1]);
  });
  return window;
}

export function answer(id: number, value: unknown): void {
  process.stdout.write(`@@${JSON.stringify({ id, ok: true, value: value ?? null })}\n`);
}

export function serveCommands<Command extends { id: number }>(
  decode: (line: string) => Command,
  run: (command: Command) => Promise<void>,
): void {
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    const command = decode(line);
    run(command).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stdout.write(`@@${JSON.stringify({ id: command.id, ok: false, error: message })}\n`);
    });
  });
  lines.on("close", () => app.quit());
  process.stdout.write("@@ready\n");
}
