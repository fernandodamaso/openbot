import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { readJsonLines } from "./complete-lines";
import { type E2eCheck, makePass } from "./e2e-report";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser, waitForProvider } from "./provider-fakes/host";
import { waitForIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/read-document-tool-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-read-document-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const files = join(root, "files");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });
mkdirSync(files, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");
const { LibraryFoldersStore } = await import("../src/backend/library-folders-store");
const { deliveryPromptInput } = await import("../src/backend/agent/delivery-content");

const CALL_MARK = "READ-CALL";
const PDF_NOTE = "openbot.read_document";

const FAKE_CODEX = fakeCodexProgram({
  version: "0.172.0",
  logPath: fakeLog,
  callMark: CALL_MARK,
  cases: `
    case "turn/start": {
      const text = inputText(message);
      const turnId = startTurn(message);
      const args = markedCall(text);
      if (!args) return setTimeout(() => finish(params.threadId, turnId), 20);
      log({ kind: "input", turnId, text, items: (params.input || []).filter((item) => item.type !== "text") });
      const attached = text.match(/^- [^:\\n]+: (.+)$/m);
      if (args.path === "ATTACHED" && attached) args.path = attached[1];
      return callTool(params.threadId, turnId, "read_document", args);
    }`,
});

const PAGE_HEIGHT = 14_000;

function pdfFile(pages: string[]): Buffer {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>"];
  const kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (const [index, text] of pages.entries()) {
    const stream = text
      .split("\n")
      .filter(Boolean)
      .map((line, row) => `BT /F1 10 Tf 20 ${PAGE_HEIGHT - 22 - row * 14} Td (${line}) Tj ET`)
      .join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
    );
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  return pdfBytes(objects);
}

function chinesePdf(pages: string[]): Buffer {
  const hex = (text: string) =>
    [...text].map((character) => character.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  const kids = pages.map((_, index) => `${6 + index * 2} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [4 0 R] >>",
    "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor 5 0 R >>",
    "<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>",
  ];
  for (const [index, text] of pages.entries()) {
    const stream = text
      .split("\n")
      .map((line, row) => `BT /F1 10 Tf 20 ${PAGE_HEIGHT - 22 - row * 14} Td <${hex(line)}> Tj ET`)
      .join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${7 + index * 2} 0 R >>`,
    );
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  return pdfBytes(objects);
}

function damagedPdf(pageObjects: string[], trailer = ""): Buffer {
  const kids = pageObjects.map((_, index) => `${4 + index} 0 R`).join(" ");
  const stream = "BT /F1 10 Tf 20 700 Td (This page of the damaged report still has all of its text) Tj ET";
  return pdfBytes(
    [
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Kids [${kids}] /Count ${pageObjects.length} >>`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      ...pageObjects.map((page) => page.replace("CONTENT", `${4 + pageObjects.length} 0 R`)),
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ],
    trailer,
  );
}

const GOOD_PAGE =
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents CONTENT >>";
const BAD_PAGE = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ) >>";
const NOT_A_PAGE = "null";

function pdfBytes(objects: string[], trailer = ""): Buffer {
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer}>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

interface ToolResult {
  success: boolean;
  contentItems: { type: string; text: string }[];
}

type LogEntry =
  | { kind: "input"; turnId: string; text: string; items: { type: string; path?: string }[] }
  | { kind?: never; turnId: string; result: ToolResult | null; error: unknown };

const logEntries = () => readJsonLines<LogEntry>(fakeLog);

const report: {
  calls: { name: string; input: string; success: boolean; result: string }[];
  checks: E2eCheck[];
  passed: boolean;
  error?: string;
} = { calls: [], checks: [], passed: false };

const pass = makePass(report.checks);

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const library = new LibraryFoldersStore(join(userData, "library-folders.json"));
const agents = new AgentService({
  store,
  mailbox,
  browser,
  sidebarLayout: sidebar,
  libraryFolders: {
    getSnapshot: () => library.getSnapshot(),
    placeInPath: (agentId, names, fileIds, context) => library.placeInPath(agentId, names, fileIds, context),
    mutate: (action, context) => library.mutate(action, context),
    removeAgent: (agentId) => library.removeAgent(agentId),
    fileAgents: () => Effect.succeed(new Map<string, string | null>()),
    fileWorkflows: () => Effect.succeed(new Map()),
  },
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  timezone: () => "UTC",
  approvalAutomation: {
    autoApproves: () => true,
    set: () => Effect.succeed({ defaultAutoApprove: true, autoApproveOverrides: {} }),
  },
});

async function readFromChat(
  name: string,
  agentId: string,
  file: string | null,
  args: { path: string; firstPage?: number; offset?: number },
) {
  const before = logEntries().length;
  const drafts = file ? await runCauseEffect(mailbox.prepareAttachments([file])) : [];
  const text = `${CALL_MARK} <<ARGS${JSON.stringify(args)}ARGS>>`;
  const receipt = await runCauseEffect(
    agents.sendMessage(
      { agentId, text, attachmentDraftIds: drafts.map((draft) => draft.id) },
      { id: "local", name: "Alex" },
    ),
  );
  const result = await waitForProvider(`${name} tool result`, () =>
    logEntries()
      .slice(before)
      .find((item) => "result" in item),
  );
  const input = logEntries()
    .slice(before)
    .find((item) => item.kind === "input");
  await waitForIdle(agents, agentId, 30_000);
  const output = result.result?.contentItems.map((item) => item.text).join("\n") ?? JSON.stringify(result.error);
  const success = result.result?.success === true;
  report.calls.push({ name, input: input?.text ?? "", success, result: output });
  return {
    success,
    output,
    deliveryId: receipt.deliveries[0]?.id ?? "",
    input,
  };
}

const RESULT_BYTES = 32_000;

async function readWhole(name: string, pages: string[][], toPdf: (pages: string[][]) => Buffer): Promise<string> {
  const file = join(files, `${name.replaceAll(" ", "-")}.pdf`);
  await writeFile(file, toPdf(pages));
  let output = "";
  let largest = 0;
  let calls = 0;
  let place: { firstPage: number; offset?: number } | null = { firstPage: 1 };
  while (place && calls < 60) {
    const read: { success: boolean; output: string } = await readFromChat(
      `${name}, part ${calls + 1}`,
      readerId,
      null,
      {
        path: file,
        ...place,
      },
    );
    assert.ok(read.success, read.output);
    largest = Math.max(largest, Buffer.byteLength(read.output));
    const field = (key: string) => Number(read.output.match(new RegExp(`"${key}":(\\d+)`))?.[1] ?? 0);
    const firstPage = field("nextPage");
    const offset = field("nextOffset");
    output += read.output
      .slice(read.output.indexOf("\n") + 1)
      .replaceAll(/^--- page \d+ ---$/gmu, "")
      .replaceAll(/^--- page \d+, continued ---\n/gmu, "");
    place = firstPage ? { firstPage, ...(offset ? { offset } : {}) } : null;
    calls += 1;
  }
  pass(`Each result of ${name} is at most ${RESULT_BYTES} bytes`, largest <= RESULT_BYTES, String(largest));
  assert.ok(calls > 1, `${name} needs more than one read.`);
  if (!name.includes("secret")) {
    const missing = pages.flat().filter((line) => !output.includes(line));
    pass(`No line of ${name} is lost`, missing.length === 0, `${missing.length} lost in ${calls} calls`);
  }
  return output;
}

let readerId = "";

try {
  await runCauseEffect(sidebar.initialize());
  await runCauseEffect(library.initialize());
  await runCauseEffect(agents.initialize());
  const reader = await runCauseEffect(
    agents.createAgentProfile({ name: "Reader", description: "Reads files.", avatarSeed: "reader", avatarHue: null }),
  );

  readerId = reader.id;

  const invoice = join(files, "invoice.pdf");
  await writeFile(invoice, pdfFile(["Invoice 4711 total 99 EUR", "Paid on 2026-11-20"]));
  const attached = await readFromChat("read an attached PDF", reader.id, invoice, { path: "ATTACHED" });
  pass("The agent input tells the agent to use read_document", attached.input?.text.includes(PDF_NOTE) === true);
  pass(
    "The PDF stays a file item, not a picture",
    attached.input?.items.some((item) => item.type === "mention") === true &&
      !attached.input?.items.some((item) => item.type === "localImage"),
    JSON.stringify(attached.input?.items),
  );
  pass(
    "read_document returns the text of each page",
    attached.success &&
      attached.output.includes("--- page 1 ---\nInvoice 4711 total 99 EUR") &&
      attached.output.includes("--- page 2 ---\nPaid on 2026-11-20") &&
      attached.output.includes('"pageCount":2') &&
      attached.output.includes('"nextPage":null'),
    attached.output,
  );

  const long = join(files, "long.pdf");
  await writeFile(long, pdfFile(Array.from({ length: 35 }, (_, index) => `Line of page ${index + 1}`)));
  const first = await readFromChat("read a long PDF", reader.id, long, { path: "ATTACHED" });
  pass(
    "A long PDF returns 30 pages and the next page to read",
    first.success &&
      first.output.includes('"lastPage":30') &&
      first.output.includes('"nextPage":31') &&
      first.output.includes("firstPage 31") &&
      !first.output.includes("Line of page 31"),
    first.output,
  );
  const rest = await readFromChat("read the rest of a long PDF", reader.id, null, { path: long, firstPage: 31 });
  pass(
    "firstPage reads the next pages",
    rest.success && rest.output.includes("Line of page 35") && rest.output.includes('"nextPage":null'),
    rest.output,
  );
  const past = await readFromChat("read past the last page", reader.id, null, { path: long, firstPage: 99 });
  pass(
    "A page after the end fails with the page count",
    !past.success && past.output.includes("only 35 pages"),
    past.output,
  );

  const lines = (page: number, count: number) =>
    Array.from({ length: count }, (_, line) => `p${page}-l${line}-${"x".repeat(50)}`);
  const densePages = Array.from({ length: 25 }, (_, page) => lines(page + 1, 50));
  await readWhole("dense pages", densePages, (page) => pdfFile(page.map((page) => page.join("\n"))));
  await readWhole("one page longer than a result", [lines(1, 950)], (page) =>
    pdfFile(page.map((page) => page.join("\n"))),
  );
  const chineseLines = Array.from({ length: 30 }, (_, page) =>
    Array.from({ length: 40 }, (_, line) => `${page + 1}\u9875${line}\u884c${"\u4f60\u597d\u4e16\u754c".repeat(8)}`),
  );
  await readWhole("dense Chinese pages", chineseLines, (pages) => chinesePdf(pages.map((page) => page.join("\n"))));

  const secret = "sk-ant-api03-Q7fK2mXv9LpR4tYw8ZsB3nHc6JdG1aEuTq5VxMoN0iPkWrSy";
  const secretLines = Array.from({ length: 950 }, (_, line) =>
    line % 3 === 0 ? secret : `row ${line} ${"y".repeat(60)}`,
  );
  const masked = await readWhole("a long page with a secret", [secretLines], (pages) =>
    pdfFile(pages.map((page) => page.join("\n"))),
  );
  pass("A split page shows no part of a secret", !/Q7fK2mXv|PkWrSy|sk-ant-api03-Q/u.test(masked));

  const wrongOffset = await readFromChat("send an old offset for a short page", reader.id, null, {
    path: long,
    firstPage: 2,
    offset: 30_000,
  });
  pass(
    "An offset after the end of the page fails, and does not skip the page",
    !wrongOffset.success && wrongOffset.output.includes("Page 2 has only"),
    wrongOffset.output,
  );

  const scanned = join(files, "scanned.pdf");
  await writeFile(scanned, pdfFile(["", ""]));
  const empty = await readFromChat("read a PDF with no text", reader.id, scanned, { path: "ATTACHED" });
  pass(
    "A PDF with no text names the pages that can be scans",
    empty.success && empty.output.includes("can be pictures, such as scans: 1, 2."),
    empty.output,
  );

  const chinese = join(files, "chinese.pdf");
  await writeFile(chinese, chinesePdf(["\u4f60\u597d\u4e16\u754c"]));
  const cjk = await readFromChat("read a PDF with a Chinese font that it does not include", reader.id, chinese, {
    path: "ATTACHED",
  });
  pass(
    "Chinese text with a predefined CMap is read",
    cjk.success && cjk.output.includes("\u4f60\u597d\u4e16\u754c"),
    cjk.output,
  );

  const mixed = join(files, "mixed.pdf");
  const cover = "Rental agreement between Northwind Property Services and the tenant named on page two";
  await writeFile(mixed, pdfFile([cover, "", cover, "Scanned with CamScanner"]));
  const partly = await readFromChat("read a partly scanned PDF", reader.id, mixed, { path: "ATTACHED" });
  pass(
    "A partly scanned PDF names only the pages that can be scans",
    partly.success && partly.output.includes("can be pictures, such as scans: 2, 4."),
    partly.output,
  );

  const broken = join(files, "broken.pdf");
  await writeFile(broken, "File not found");
  const damaged = await readFromChat("read a damaged PDF", reader.id, broken, { path: "ATTACHED" });
  pass(
    "A damaged PDF fails with a plain reason",
    !damaged.success && damaged.output.includes("not a valid PDF"),
    damaged.output,
  );

  const readDamaged = async (name: string, content: Buffer) => {
    const file = join(files, `${name.replaceAll(" ", "-")}.pdf`);
    await writeFile(file, content);
    return readFromChat(name, reader.id, file, { path: "ATTACHED" });
  };
  const goodText = "This page of the damaged report still has all of its text";
  const oneBadPage = await readDamaged("one bad page", damagedPdf([GOOD_PAGE, BAD_PAGE, GOOD_PAGE]));
  pass(
    "A PDF with one bad page gives the other pages and names the bad one",
    oneBadPage.success &&
      oneBadPage.output.includes(`--- page 1 ---\n${goodText}`) &&
      oneBadPage.output.includes(`--- page 3 ---\n${goodText}`) &&
      oneBadPage.output.includes("could not read these pages, because they can be damaged: 2. Tell the user") &&
      !oneBadPage.output.includes("such as scans"),
    oneBadPage.output,
  );
  const brokenList = await readDamaged("a broken page list", damagedPdf([GOOD_PAGE, NOT_A_PAGE, GOOD_PAGE]));
  pass(
    "A PDF with a broken page list says that later pages can be missing",
    brokenList.success &&
      brokenList.output.includes(`--- page 1 ---\n${goodText}`) &&
      brokenList.output.includes("can have more pages after page 2"),
    brokenList.output,
  );
  const allBad = await readDamaged("only bad pages", damagedPdf([BAD_PAGE]));
  pass(
    "A PDF with only bad pages fails with a reason and a next step",
    !allBad.success && allBad.output.includes("can be damaged: 1.") && allBad.output.includes("new copy"),
    allBad.output,
  );
  const certificate = await readDamaged(
    "a certificate",
    damagedPdf([GOOD_PAGE], "/ID [<00> <00>] /Encrypt << /Filter /Adobe.PubSec /V 4 /R 4 >> "),
  );
  pass(
    "A PDF protected with a certificate fails with that reason",
    !certificate.success && certificate.output.includes("such as a certificate"),
    certificate.output,
  );

  const notes = join(files, "notes.txt");
  await writeFile(notes, "Plain notes.");
  const text = await readFromChat("attach a text file", reader.id, notes, { path: "ATTACHED" });
  pass("A message without a PDF has no read_document note", text.input?.text.includes(PDF_NOTE) === false);

  const delivery = mailbox.getDelivery(attached.deliveryId);
  assert.ok(delivery, "The delivery with the PDF is stored.");
  const toldToRead = AGENT_PROVIDERS.filter((provider) =>
    deliveryPromptInput(delivery, {
      agentNames: new Map(),
      snapshot: { agentId: reader.id, threadId: null, activeTurnId: null, revision: 0, messages: [] },
      routineRun: null,
      provider,
    }).some((item) => item.type === "text" && item.text.includes("Read the text of an attached PDF with")),
  );
  pass(
    "Only providers with no PDF reader are told to use read_document first",
    toldToRead.join() === "codex,pi,inception,deepseek,openrouter",
    toldToRead.join(),
  );

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
