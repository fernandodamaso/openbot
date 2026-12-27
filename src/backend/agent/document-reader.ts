import { existsSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Duration, Effect, Schema } from "effect";
import { z } from "zod";
import { splitsSurrogatePair } from "../model-text-limit";
import type { PdfPages, PdfTextReply, PdfTextRequest } from "./pdf-text-worker";

export const READ_DOCUMENT_MAX_FILE_BYTES = 50 * 1024 * 1024;
const READ_DEADLINE = Duration.seconds(60);
const RESULT_BYTES = 32_000;
const PAGE_INFO_BYTES = 1_500;
const TEXT_BYTES = RESULT_BYTES - PAGE_INFO_BYTES;
const MOST_BYTES_PER_UTF16_UNIT = 3;
const LITTLE_TEXT_LENGTH = 50;
const NEW_COPY_STEP =
  "Try your own PDF or image tools. If they cannot read it, ask the user for a new copy, such as the PDF printed to a new PDF file.";
const UNREADABLE_PDF = `OpenBot could not read this PDF. It can be damaged, or use a format that OpenBot does not support. ${NEW_COPY_STEP}`;

const logger = createOpenBotLogger("document-reader");

export const readDocumentToolShape = {
  path: z.string().min(1).max(INPUT_LIMITS.path).describe("An absolute path, or a path in your workspace."),
  firstPage: z.number().int().min(1).optional().describe("The first page to read. Default 1."),
  offset: z.number().int().min(0).optional().describe("Where to start in firstPage: nextOffset of the last call."),
};

export const readDocumentToolSchema = z.strictObject(readDocumentToolShape);

class DocumentReadFailed extends Schema.TaggedError<DocumentReadFailed>()("DocumentReadFailed", {
  reason: Schema.String,
}) {}

function workerPath(): string {
  const built = join(import.meta.dirname, "pdf-text-worker.js");
  return existsSync(built) ? built : join(import.meta.dirname, "pdf-text-worker.ts");
}

function runPdfTextWorker(request: PdfTextRequest, signal: AbortSignal): Promise<PdfTextReply> {
  const worker = new Worker(workerPath(), { workerData: request });
  const stop = () => void worker.terminate();
  signal.addEventListener("abort", stop, { once: true });
  return new Promise<PdfTextReply>((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("The PDF worker stopped.")));
  }).finally(() => {
    signal.removeEventListener("abort", stop);
    stop();
  });
}

interface PdfPlace {
  firstPage: number;
  offset: number;
}

interface PdfReading {
  pageCount: number;
  firstPage: number;
  lastPage: number;
  nextPage: number | null;
  nextOffset: number | null;
  note: string | null;
  text: string;
}

function startThatFits(text: string, bytes: number): string {
  let end = Math.min(text.length, bytes);
  for (;;) {
    const excess = Buffer.byteLength(text.slice(0, end)) - bytes;
    if (excess <= 0) break;
    end -= Math.ceil(excess / MOST_BYTES_PER_UTF16_UNIT);
  }
  return text.slice(0, splitsSurrogatePair(text, end) ? end - 1 : end);
}

function failedPagesNote(failedPages: readonly number[], pageCount: number): string {
  const missing = failedPages.includes(pageCount)
    ? ` The PDF can have more pages after page ${pageCount} that OpenBot cannot find.`
    : "";
  return `OpenBot could not read these pages, because they can be damaged: ${failedPages.join(", ")}.${missing} Tell the user which pages are missing. ${NEW_COPY_STEP}`;
}

function readingNote(
  failedPages: readonly number[],
  pageCount: number,
  pagesWithLittleText: readonly number[],
  next: PdfPlace | null,
): string | null {
  const notes: string[] = [];
  if (failedPages.length > 0) notes.push(failedPagesNote(failedPages, pageCount));
  if (pagesWithLittleText.length > 0)
    notes.push(
      `These pages have little or no text, so they can be pictures, such as scans: ${pagesWithLittleText.join(", ")}. read_document cannot read text in pictures. If you need these pages, look at them with your own PDF or image tools. If you cannot, tell the user.`,
    );
  if (next)
    notes.push(
      `Call read_document again with firstPage ${next.firstPage}${next.offset > 0 ? ` and offset ${next.offset}` : ""} for the next part.`,
    );
  return notes.join(" ") || null;
}

function pdfReading({ pageCount, texts, failures }: PdfPages, { firstPage, offset }: PdfPlace): PdfReading {
  const blocks: string[] = [];
  const pagesWithLittleText: number[] = [];
  let bytes = 0;
  let next: PdfPlace | null = null;
  for (const [index, text] of texts.entries()) {
    const number = firstPage + index;
    const start = index === 0 ? offset : 0;
    const heading = `--- page ${number}${start > 0 ? ", continued" : ""} ---\n`;
    const content = text.slice(start);
    const room = TEXT_BYTES - bytes - Buffer.byteLength(heading);
    const fits = Buffer.byteLength(content) <= room;
    if (!fits && blocks.length > 0) {
      next = { firstPage: number, offset: 0 };
      break;
    }
    const shown = fits ? content : startThatFits(content, room);
    const block = `${heading}${shown}`;
    blocks.push(block);
    bytes += Buffer.byteLength(block) + 2;
    if (text.length < LITTLE_TEXT_LENGTH && !failures.some(({ page }) => page === number))
      pagesWithLittleText.push(number);
    if (!fits) {
      next = { firstPage: number, offset: start + shown.length };
      break;
    }
  }
  const lastPage = firstPage + blocks.length - 1;
  if (!next && lastPage < pageCount) next = { firstPage: lastPage + 1, offset: 0 };
  const failedPages = failures.map(({ page }) => page).filter((page) => page <= lastPage);
  return {
    pageCount,
    firstPage,
    lastPage,
    nextPage: next?.firstPage ?? null,
    nextOffset: next && next.offset > 0 ? next.offset : null,
    note: readingNote(failedPages, pageCount, pagesWithLittleText, next),
    text: blocks.join("\n\n"),
  };
}

export const readPdfText = Effect.fn("DocumentReader.readPdfText")(function* (
  bytes: Uint8Array,
  place: PdfPlace,
  redact: (text: string) => string,
) {
  const reply = yield* Effect.tryPromise({
    try: (signal) => runPdfTextWorker({ bytes, firstPage: place.firstPage, enoughBytes: TEXT_BYTES }, signal),
    catch: (cause) => {
      logger.warn("The PDF worker failed.", { error: toLogValue(cause) });
      return new DocumentReadFailed({ reason: UNREADABLE_PDF });
    },
  }).pipe(
    Effect.timeoutOrElse({
      duration: READ_DEADLINE,
      orElse: () => Effect.fail(new DocumentReadFailed({ reason: "Reading the PDF took too long." })),
    }),
  );
  if ("failure" in reply) {
    if (reply.cause) logger.warn("A PDF could not be read.", { cause: reply.cause });
    return yield* new DocumentReadFailed({ reason: reply.failure ?? UNREADABLE_PDF });
  }
  const { pageCount, failures } = reply.pages;
  if (failures.length > 0) logger.warn("Some pages of a PDF could not be read.", { pageCount, failures });
  const noPageLeft = place.firstPage + reply.pages.texts.length > pageCount;
  if (noPageLeft && failures.length === reply.pages.texts.length)
    return yield* new DocumentReadFailed({
      reason: failedPagesNote(
        failures.map(({ page }) => page),
        pageCount,
      ),
    });
  const texts = reply.pages.texts.map(redact);
  const firstLength = texts[0]?.length ?? 0;
  if (place.offset > 0 && place.offset >= firstLength)
    return yield* new DocumentReadFailed({
      reason: `Page ${place.firstPage} has only ${firstLength} characters. Send offset only with the nextPage of the same result.`,
    });
  return pdfReading({ pageCount, texts, failures }, place);
});
