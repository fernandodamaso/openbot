import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import type { Server } from "node:net";
import { dirname } from "node:path";
import type { DynamicToolResult } from "../src/backend/protocol";

export function argument(name: string) {
  const prefix = `--${name}=`;
  for (const token of process.argv) {
    if (!token.startsWith(prefix)) continue;
    const value = token.substring(prefix.length);
    if (value) return value;
    break;
  }
  throw new Error(`Missing ${name}.`);
}

export function fixturePaths() {
  return { fixtureRoot: argument("fixture-root"), reportPath: argument("report-path") };
}

export async function listenOnLoopback(server: Server) {
  const opened = once(server, "listening");
  server.listen({ host: "127.0.0.1", port: 0 });
  await opened;
  const bound = server.address();
  if (bound === null || typeof bound === "string") throw new Error("Fixture server address missing.");
  return bound.port;
}

interface FixtureReport {
  status: string;
  runId: string;
}

export async function writeJsonReport<Report>(path: string, record: Report) {
  const json = JSON.stringify(record, null, 2);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${json}\n`);
}

export async function writeFixtureReport<Report extends FixtureReport>(path: string, record: Report) {
  await writeJsonReport(path, record);
}

export function toolText(result: DynamicToolResult): string {
  const item = result.contentItems.find((content) => content.type === "inputText");
  assert(item?.type === "inputText", "Missing fixture tool text.");
  return item.text;
}
