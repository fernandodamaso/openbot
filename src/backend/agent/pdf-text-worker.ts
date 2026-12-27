import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
import { getDocument, type PDFDocumentProxy, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";

const PAGES_PER_READ = 30;
const UNSUPPORTED_PROTECTION = /encryption (?:method|algorithm)/u;
const FILE_CONTENT_START = /[:"'`]/u;

export interface PdfTextRequest {
  bytes: Uint8Array;
  firstPage: number;
  enoughBytes: number;
}

interface PdfPageFailure {
  page: number;
  cause: string;
}

export interface PdfPages {
  pageCount: number;
  texts: string[];
  failures: PdfPageFailure[];
}

export type PdfTextReply = { pages: PdfPages } | { failure: string | null; cause: string | null };

class PdfPageOutOfRange extends Error {}

function cMapUrl(): string {
  const built = join(import.meta.dirname, "pdf-cmaps");
  const directory = existsSync(built)
    ? built
    : join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "cmaps");
  return `${directory}/`;
}

function knownFailureReason(cause: unknown): string | null {
  if (cause instanceof PdfPageOutOfRange) return cause.message;
  const name = cause instanceof Error ? cause.name : "";
  if (name === "PasswordException") return "The PDF has a password. OpenBot cannot open a PDF with a password.";
  if (name === "InvalidPDFException") return "The file is not a valid PDF, or it is damaged.";
  if (cause instanceof Error && UNSUPPORTED_PROTECTION.test(cause.message))
    return "The PDF has a protection that OpenBot cannot open, such as a certificate or a document rights system. Ask the user for a copy without this protection.";
  return null;
}

function causeWithoutFileContent(cause: unknown): string {
  if (!(cause instanceof Error)) return "Unknown";
  return `${cause.name}: ${cause.message.split(FILE_CONTENT_START, 1)[0]}`;
}

function pageText(items: readonly object[]): string {
  return items
    .map((item) => ("str" in item ? `${item.str}${"hasEOL" in item && item.hasEOL ? "\n" : ""}` : ""))
    .join("")
    .trim();
}

async function readPage(document: PDFDocumentProxy, number: number): Promise<string> {
  const page = await document.getPage(number);
  const text = pageText((await page.getTextContent()).items);
  page.cleanup();
  return text;
}

async function extractPdfText({ bytes, firstPage, enoughBytes }: PdfTextRequest): Promise<PdfPages> {
  const loading = getDocument({
    data: bytes,
    cMapUrl: cMapUrl(),
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const document = await loading.promise;
    const pageCount = document.numPages;
    if (firstPage > pageCount)
      throw new PdfPageOutOfRange(`The PDF has only ${pageCount} ${pageCount === 1 ? "page" : "pages"}.`);
    const texts: string[] = [];
    const failures: PdfPageFailure[] = [];
    let bytesAfterFirstPage = 0;
    for (let number = firstPage; number <= pageCount && texts.length < PAGES_PER_READ; number += 1) {
      const text = await readPage(document, number).catch((cause: unknown) => {
        failures.push({ page: number, cause: causeWithoutFileContent(cause) });
        return "";
      });
      if (number > firstPage) bytesAfterFirstPage += Buffer.byteLength(text);
      texts.push(text);
      if (bytesAfterFirstPage > enoughBytes) break;
    }
    return { pageCount, texts, failures };
  } finally {
    await loading.destroy();
  }
}

async function reply(request: PdfTextRequest): Promise<PdfTextReply> {
  try {
    return { pages: await extractPdfText(request) };
  } catch (cause) {
    return {
      failure: knownFailureReason(cause),
      cause: cause instanceof PdfPageOutOfRange ? null : causeWithoutFileContent(cause),
    };
  }
}

if (parentPort) parentPort.postMessage(await reply(workerData));
