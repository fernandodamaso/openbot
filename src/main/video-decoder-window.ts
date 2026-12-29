import { randomUUID } from "node:crypto";
import { Effect, Schema, Semaphore } from "effect";
import { BrowserWindow, session as electronSession, type Session, type WebContents } from "electron";
import { runCauseEffect } from "../backend/effect-boundary";
import type { PreviewFile } from "./attachment-previews";
import { fileResponse } from "./file-response";

const VIDEO_SCHEME = "openbot-video";
const PAGE_POLICY = `default-src 'none'; connect-src ${VIDEO_SCHEME}:; media-src ${VIDEO_SCHEME}: blob:`;
const PAGE_REQUEST = new RegExp(`^(?:blob:)?${VIDEO_SCHEME}:`, "u");

type DecoderFiles = ReadonlyMap<string, PreviewFile>;

export class VideoDecoderFailed extends Schema.TaggedError<VideoDecoderFailed>()("VideoDecoderFailed", {
  cause: Schema.Defect(),
}) {}

export class VideoDecoderWindow {
  readonly #partition: string;
  readonly #lock = Semaphore.makeUnsafe(1);
  readonly #files = new Map<string, DecoderFiles>();
  #session: Session | null = null;

  constructor(partition: string) {
    this.#partition = partition;
  }

  use<A, E>(
    files: DecoderFiles,
    decode: (contents: WebContents, origin: string) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E | VideoDecoderFailed> {
    return this.#lock.withPermit(
      Effect.acquireUseRelease(
        Effect.try({ try: () => this.#open(files), catch: (cause) => new VideoDecoderFailed({ cause }) }),
        ({ token, window }) => decode(window.webContents, `${VIDEO_SCHEME}://${token}`),
        ({ token, window }) =>
          Effect.sync(() => {
            this.#files.delete(token);
            if (!window.isDestroyed()) window.destroy();
          }),
      ),
    );
  }

  #open(files: DecoderFiles) {
    const window = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        session: this.#decoderSession(),
      },
    });
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.on("will-redirect", (event) => event.preventDefault());
    const token = randomUUID().replaceAll("-", "");
    this.#files.set(token, files);
    return { token, window };
  }

  #decoderSession(): Session {
    if (this.#session) return this.#session;
    const session = electronSession.fromPartition(this.#partition);
    session.protocol.handle(VIDEO_SCHEME, async (request) => {
      const url = new URL(request.url);
      const files = this.#files.get(url.hostname);
      const name = url.pathname.slice(1);
      if (files && name === "page")
        return new Response("<!doctype html><meta charset=utf-8><title>Video</title>", {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy": PAGE_POLICY,
            "Cache-Control": "no-store",
          },
        });
      const file = files?.get(name);
      if (!file) return new Response("Not found", { status: 404 });
      try {
        return await runCauseEffect(
          fileResponse(
            file.path,
            { "Content-Type": file.mimeType, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
            request.headers.get("Range"),
          ),
        );
      } catch {
        return new Response("Not found", { status: 404 });
      }
    });
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !PAGE_REQUEST.test(details.url) }));
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    session.on("will-download", (event) => event.preventDefault());
    this.#session = session;
    return session;
  }
}
