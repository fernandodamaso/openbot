import { ATTACHMENT_PREVIEW_EDGE } from "@openbot/contracts/team-protocol/attachment-preview-v1";
import { Effect, Schema } from "effect";
import type { PreviewFile } from "./attachment-previews";
import { VideoDecoderFailed, VideoDecoderWindow } from "./video-decoder-window";

const POSTER_TIMEOUT = "10 seconds";
const JPEG_QUALITY = 0.82;
const JPEG_DATA_URL = "data:image/jpeg;base64,";

const PosterResult = Schema.NullOr(Schema.String);

function firstFrameScript(url: string): string {
  return `new Promise((resolve) => {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.onerror = () => resolve(null);
  video.onloadeddata = () => {
    const longSide = Math.max(video.videoWidth, video.videoHeight);
    if (longSide === 0) return resolve(null);
    const scale = Math.min(1, ${ATTACHMENT_PREVIEW_EDGE} / longSide);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    resolve(canvas.toDataURL("image/jpeg", ${JPEG_QUALITY}));
  };
  video.src = ${JSON.stringify(url)};
})`;
}

export class VideoPosterMaker {
  readonly #decoder = new VideoDecoderWindow("openbot-video-poster");

  readonly make = Effect.fn("VideoPosterMaker.make")(function* (this: VideoPosterMaker, video: PreviewFile) {
    const frame = yield* this.#decoder.use(new Map([["video", video]]), (contents, origin) =>
      Effect.tryPromise({
        try: () =>
          contents
            .loadURL(`${origin}/page`)
            .then(() => contents.executeJavaScript(firstFrameScript(`${origin}/video`))),
        catch: (cause) => new VideoDecoderFailed({ cause }),
      }).pipe(
        Effect.flatMap((value) => Schema.decodeUnknownEffect(PosterResult)(value)),
        Effect.mapError((cause) => new VideoDecoderFailed({ cause })),
        Effect.timeoutOrElse({
          duration: POSTER_TIMEOUT,
          orElse: () => Effect.fail(new VideoDecoderFailed({ cause: new Error("The video gave no frame in time.") })),
        }),
      ),
    );
    return frame?.startsWith(JPEG_DATA_URL) ? Buffer.from(frame.slice(JPEG_DATA_URL.length), "base64") : null;
  });
}
