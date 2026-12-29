import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { imageSizeFromBytes } from "@openbot/contracts/image-size";
import {
  ATTACHMENT_PREVIEW_EDGE,
  ATTACHMENT_PREVIEW_SOURCE_BYTES,
  ATTACHMENT_PREVIEW_SOURCE_PIXELS,
} from "@openbot/contracts/team-protocol/attachment-preview-v1";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Deferred, Effect, Exit } from "effect";
import { type NativeImage, nativeImage } from "electron";
import { rgbaToThumbHash } from "thumbhash";
import { jpegFacts, PNG_SIGNATURE, upright } from "./agent-image-fit";
import { PermitGate } from "./permit-gate";

const PREVIEW_FORMAT = `v1-${ATTACHMENT_PREVIEW_EDGE}`;
const PREVIEW_CACHE_BYTES = 512 * 1024 * 1024;
const PREVIEW_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const PRUNE_EVERY = 64;
const PRUNE_CONCURRENCY = 16;
const SMALL_FILE_BYTES = 256 * 1024;
const JPEG_QUALITY = 82;
const KNOWN_ENTRIES = 4096;
const POSTER_FORMAT = `poster-v1-${ATTACHMENT_PREVIEW_EDGE}`;
const THUMBHASH_FORMAT = "th-v1";
const THUMBHASH_EDGE = 100;
const THUMBHASH_EXTENSION = "th";
const THUMBHASH_SOURCE_PIXELS = 2048 * 2048;

export interface PreviewFile {
  path: string;
  mimeType: string;
}

type Encoded = { bytes: Buffer; mimeType: "image/jpeg" | "image/png"; thumbhash?: string | null | undefined };
type KnownPreview = PreviewFile | "source" | "source-small" | "source-large";

type FirstFrame = (video: PreviewFile) => Effect.Effect<Buffer | null, unknown>;

const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png" } as const;
const SOURCE_MARK = "src";

interface DecodedPicture {
  file: Buffer;
  png: boolean;
  orientation: number;
  source: NativeImage;
}

function decodedPicture(bytes: Uint8Array, maxPixels = ATTACHMENT_PREVIEW_SOURCE_PIXELS): DecodedPicture | null {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jpeg = file[0] === 0xff && file[1] === 0xd8;
  const png = file.length >= 24 && file.subarray(0, 8).equals(PNG_SIGNATURE);
  if (!jpeg && !png) return null;
  const facts = jpeg ? jpegFacts(file) : { orientation: 1, pixels: file.readUInt32BE(16) * file.readUInt32BE(20) };
  if (facts.pixels === 0 || facts.pixels > maxPixels) return null;
  const source = nativeImage.createFromBuffer(file);
  return source.isEmpty() ? null : { file, png, orientation: facts.orientation, source };
}

function fittedPicture(source: NativeImage, edge: number, orientation: number): NativeImage {
  const { width, height } = source.getSize();
  const scale = Math.min(1, edge / Math.max(width, height));
  const resized =
    scale < 1
      ? source.resize({
          width: Math.max(1, Math.round(width * scale)),
          height: Math.max(1, Math.round(height * scale)),
          quality: "good",
        })
      : source;
  return upright(resized, orientation);
}

function thumbhashFromImage(source: NativeImage, orientation: number): string | null {
  const fitted = fittedPicture(source, THUMBHASH_EDGE, orientation);
  const { width, height } = fitted.getSize();
  if (width > THUMBHASH_EDGE || height > THUMBHASH_EDGE) return null;
  return Buffer.from(rgbaToThumbHash(width, height, straightRgba(fitted.toBitmap()))).toString("base64");
}

function previewImage(bytes: Uint8Array, edge: number): Encoded | null {
  const picture = decodedPicture(bytes);
  if (!picture) return null;
  const { file, png, orientation, source } = picture;
  const { width, height } = source.getSize();
  if (Math.max(width, height) <= edge && file.length <= SMALL_FILE_BYTES && orientation === 1) return null;
  const fitted = fittedPicture(source, edge, orientation);
  const encoded =
    png && hasClearPixels(fitted.toBitmap())
      ? { bytes: fitted.toPNG(), mimeType: "image/png" as const }
      : { bytes: fitted.toJPEG(JPEG_QUALITY), mimeType: "image/jpeg" as const };
  if (encoded.bytes.length === 0 || encoded.bytes.length >= file.length) return null;
  return { ...encoded, thumbhash: thumbhashFromImage(fitted, 1) };
}

function pictureThumbhash(bytes: Uint8Array): string | null {
  const picture = decodedPicture(bytes, THUMBHASH_SOURCE_PIXELS);
  if (!picture) return null;
  return thumbhashFromImage(picture.source, picture.orientation);
}

function straightRgba(bitmap: Buffer): Uint8Array {
  const rgba = new Uint8Array(bitmap.length);
  for (let index = 0; index + 3 < bitmap.length; index += 4) {
    const alpha = bitmap[index + 3] ?? 0;
    const straight = (value: number) => (alpha === 0 ? 0 : Math.min(255, Math.round((value * 255) / alpha)));
    rgba[index] = straight(bitmap[index + 2] ?? 0);
    rgba[index + 1] = straight(bitmap[index + 1] ?? 0);
    rgba[index + 2] = straight(bitmap[index] ?? 0);
    rgba[index + 3] = alpha;
  }
  return rgba;
}

function hasClearPixels(bitmap: Buffer): boolean {
  for (let index = 3; index < bitmap.length; index += 4) if ((bitmap[index] ?? 255) < 255) return true;
  return false;
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function resolveKnown(known: KnownPreview, source: PreviewFile): PreviewFile | null {
  if (known === "source-small") return source;
  if (known === "source-large" || known === "source") return null;
  return known;
}

export class AttachmentPreviews {
  readonly #root: string;
  readonly #firstFrame: FirstFrame;
  readonly #logger = createOpenBotLogger("attachment-previews");
  readonly #known = new Map<string, KnownPreview>();
  readonly #pending = new Map<string, Deferred.Deferred<KnownPreview>>();
  readonly #imageWork = new PermitGate(1);
  #written = 0;
  #pruning = false;

  constructor(root: string, firstFrame: FirstFrame) {
    this.#root = root;
    this.#firstFrame = firstFrame;
  }

  readonly file = Effect.fn("AttachmentPreviews.file")(function* (
    this: AttachmentPreviews,
    attachmentId: string,
    source: PreviewFile,
  ) {
    const found = yield* this.#copy(
      hash(`${PREVIEW_FORMAT}:${attachmentId}`),
      this.#pictureCopy(source),
      () => smallSourceMark(source),
      attachmentId,
    );
    return resolveKnown(found, source);
  });

  readonly poster = Effect.fn("AttachmentPreviews.poster")(function* (
    this: AttachmentPreviews,
    attachmentId: string,
    video: PreviewFile,
  ) {
    const key = hash(`${POSTER_FORMAT}:${attachmentId}`);
    const found = yield* this.#copy(
      key,
      this.#firstFrame(video).pipe(
        Effect.map((bytes): Encoded | null => (bytes ? { bytes, mimeType: "image/jpeg" } : null)),
      ),
      () => Effect.succeed("source" as const),
    );
    if (typeof found === "string") {
      this.#remember(key, found);
      return null;
    }
    return found;
  });

  #copy = Effect.fn("AttachmentPreviews.copy")(function* (
    this: AttachmentPreviews,
    key: string,
    encode: Effect.Effect<Encoded | null, unknown>,
    fallback: () => Effect.Effect<"source" | "source-small" | "source-large">,
    thumbhashAttachmentId?: string,
  ): Effect.fn.Return<KnownPreview> {
    const known = this.#known.get(key);
    if (known) {
      this.#remember(key, known);
      return known;
    }
    const pending = this.#pending.get(key);
    if (pending) return yield* Deferred.await(pending);
    const request = Deferred.makeUnsafe<KnownPreview>();
    this.#pending.set(key, request);
    return yield* this.#find(key, encode, fallback, thumbhashAttachmentId).pipe(
      Effect.tap((value) => Effect.sync(() => this.#remember(key, value))),
      Effect.catch((cause) =>
        Effect.gen({ self: this }, function* () {
          this.#logger.warn("An attachment preview could not be made.", { cause: toLogValue(cause) });
          return yield* fallback();
        }),
      ),
      Effect.onExit((exit) => Deferred.done(request, exit)),
      Effect.ensuring(Effect.sync(() => this.#pending.delete(key))),
    );
  });

  readonly thumbhash = Effect.fn("AttachmentPreviews.thumbhash")(function* (
    this: AttachmentPreviews,
    attachmentId: string,
    source: PreviewFile,
  ) {
    const path = join(this.#root, `${hash(`${THUMBHASH_FORMAT}:${attachmentId}`)}.${THUMBHASH_EXTENSION}`);
    if (yield* exists(path)) {
      const saved = (yield* Effect.tryPromise(() => readFile(path, "utf8"))).trim();
      return saved || null;
    }
    const picture = yield* this.#thumbhashSource(attachmentId, source);
    if (picture === "wait") return yield* Effect.fail(new Error("The picture copy is not made yet."));
    const thumbhash = picture
      ? yield* this.#runImageWork(
          Effect.try(() => pictureThumbhash(picture)),
          false,
        )
      : null;
    yield* Effect.tryPromise(() => mkdir(this.#root, { recursive: true }));
    yield* this.#write(path, Buffer.from(thumbhash ?? "", "utf8"));
    return thumbhash;
  });

  #thumbhashSource = Effect.fn("AttachmentPreviews.thumbhashSource")(function* (
    this: AttachmentPreviews,
    attachmentId: string,
    source: PreviewFile,
  ) {
    const metadata = yield* Effect.tryPromise(() => stat(source.path));
    if (metadata.size <= SMALL_FILE_BYTES) {
      const bytes = yield* Effect.tryPromise(() => readFile(source.path));
      const size = imageSizeFromBytes(bytes);
      return size && size.width * size.height <= THUMBHASH_SOURCE_PIXELS ? bytes : null;
    }
    const key = hash(`${PREVIEW_FORMAT}:${attachmentId}`);
    for (const extension of Object.values(EXTENSIONS)) {
      const copy = join(this.#root, `${key}.${extension}`);
      if (yield* exists(copy)) return yield* Effect.tryPromise(() => readFile(copy));
    }
    return (yield* exists(join(this.#root, `${key}.${SOURCE_MARK}`))) ? null : ("wait" as const);
  });

  #pictureCopy(source: PreviewFile): Effect.Effect<Encoded | null, unknown> {
    return Effect.tryPromise(() => stat(source.path)).pipe(
      Effect.flatMap((metadata) =>
        metadata.size > ATTACHMENT_PREVIEW_SOURCE_BYTES
          ? Effect.succeed(null)
          : this.#runImageWork(
              Effect.tryPromise(() => readFile(source.path)).pipe(
                Effect.flatMap((bytes) => Effect.try(() => previewImage(bytes, ATTACHMENT_PREVIEW_EDGE))),
              ),
              true,
            ),
      ),
    );
  }

  #find = Effect.fn("AttachmentPreviews.find")(function* (
    this: AttachmentPreviews,
    key: string,
    encode: Effect.Effect<Encoded | null, unknown>,
    fallback: () => Effect.Effect<"source" | "source-small" | "source-large">,
    thumbhashAttachmentId?: string,
  ): Effect.fn.Return<KnownPreview, unknown> {
    const copies = Object.entries(EXTENSIONS).map(([mimeType, extension]) => ({
      path: join(this.#root, `${key}.${extension}`),
      mimeType,
    }));
    const mark = join(this.#root, `${key}.${SOURCE_MARK}`);
    const found = yield* Effect.all([...copies.map((copy) => exists(copy.path)), exists(mark)], {
      concurrency: "unbounded",
    });
    const copy = copies.find((_, index) => found[index]);
    if (copy) return copy;
    if (found[copies.length]) return yield* fallback();
    const encoded = yield* encode;
    yield* Effect.tryPromise(() => mkdir(this.#root, { recursive: true }));
    if (!encoded) {
      yield* this.#write(join(this.#root, `${key}.${SOURCE_MARK}`), Buffer.alloc(0));
      return yield* fallback();
    }
    const path = join(this.#root, `${key}.${EXTENSIONS[encoded.mimeType]}`);
    yield* this.#write(path, encoded.bytes);
    if (thumbhashAttachmentId && encoded.thumbhash !== null && encoded.thumbhash !== undefined) {
      const thumbhashPath = join(
        this.#root,
        `${hash(`${THUMBHASH_FORMAT}:${thumbhashAttachmentId}`)}.${THUMBHASH_EXTENSION}`,
      );
      yield* this.#write(thumbhashPath, Buffer.from(encoded.thumbhash, "utf8")).pipe(Effect.catch(() => Effect.void));
    }
    return { path, mimeType: encoded.mimeType };
  });

  #write = Effect.fn("AttachmentPreviews.write")(function* (this: AttachmentPreviews, path: string, bytes: Buffer) {
    const temporary = `${path}.${randomUUID()}.tmp`;
    yield* Effect.tryPromise(() => writeFile(temporary, bytes)).pipe(
      Effect.flatMap(() => Effect.tryPromise(() => rename(temporary, path))),
      Effect.onExit((exit) =>
        Exit.isFailure(exit) ? Effect.promise(() => rm(temporary, { force: true })) : Effect.void,
      ),
    );
    if (this.#written++ % PRUNE_EVERY === 0 && !this.#pruning) yield* Effect.forkDetach(this.#prune());
  });

  #runImageWork<T, E>(work: Effect.Effect<T, E>, priority: boolean) {
    return this.#imageWork.withPermit(
      Effect.callback<void>((resume) => {
        const timer = setImmediate(() => resume(Effect.void));
        return Effect.sync(() => clearImmediate(timer));
      }).pipe(Effect.andThen(work)),
      priority,
    );
  }

  #prune = Effect.fn("AttachmentPreviews.prune")(function* (this: AttachmentPreviews) {
    if (this.#pruning) return;
    this.#pruning = true;
    yield* Effect.gen({ self: this }, function* () {
      const names = yield* Effect.tryPromise(() => readdir(this.#root)).pipe(Effect.catch(() => Effect.succeed([])));
      const scanned = yield* Effect.forEach(
        names,
        (name) =>
          Effect.tryPromise(() => stat(join(this.#root, name))).pipe(
            Effect.map((metadata) => (metadata.isFile() ? { name, size: metadata.size, at: metadata.mtimeMs } : null)),
            Effect.catch(() => Effect.succeed(null)),
          ),
        { concurrency: PRUNE_CONCURRENCY },
      );
      const files = scanned.filter((entry) => entry !== null);
      files.sort((left, right) => left.at - right.at);
      let total = files.reduce((sum, file) => sum + file.size, 0);
      const oldest = Date.now() - PREVIEW_MAX_AGE_MS;
      const evicted: string[] = [];
      for (const file of files) {
        if (total <= PREVIEW_CACHE_BYTES && file.at >= oldest) break;
        evicted.push(file.name);
        total -= file.size;
      }
      yield* Effect.forEach(
        evicted,
        (name) =>
          Effect.tryPromise(() => rm(join(this.#root, name), { force: true })).pipe(
            Effect.ignore,
            Effect.tap(() => Effect.sync(() => this.#known.delete(name.replace(/\..*$/u, "")))),
          ),
        { concurrency: PRUNE_CONCURRENCY, discard: true },
      );
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.#pruning = false;
        }),
      ),
    );
  });

  #remember(key: string, value: KnownPreview): void {
    this.#known.delete(key);
    this.#known.set(key, value);
    for (const oldKey of this.#known.keys()) {
      if (this.#known.size <= KNOWN_ENTRIES) break;
      this.#known.delete(oldKey);
    }
  }
}

function smallSourceMark(source: PreviewFile): Effect.Effect<"source-small" | "source-large"> {
  return smallSource(source).pipe(
    Effect.map((small) => (small ? ("source-small" as const) : ("source-large" as const))),
  );
}

function smallSource(source: PreviewFile): Effect.Effect<PreviewFile | null> {
  return Effect.tryPromise(() => stat(source.path)).pipe(
    Effect.map((metadata) => (metadata.isFile() && metadata.size <= SMALL_FILE_BYTES ? source : null)),
    Effect.catch(() => Effect.succeed(null)),
  );
}

function exists(path: string): Effect.Effect<boolean> {
  return Effect.tryPromise(() => stat(path)).pipe(
    Effect.map((metadata) => metadata.isFile()),
    Effect.catch(() => Effect.succeed(false)),
  );
}
