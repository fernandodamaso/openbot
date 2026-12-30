import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import { ConversationRuntime } from "../../src/backend/agent/conversation-runtime";
import {
  type ProviderHooks,
  type ProviderIdleRelease,
  ProviderRuntime,
} from "../../src/backend/agent/provider-runtime";
import type { AgentStore } from "../../src/backend/agent-store";
import { BUILT_IN_PROVIDER_DRIVERS, NO_PROVIDER_CREDENTIALS } from "../../src/backend/provider-drivers";
import { idleProviderHooks } from "./host";

const fakeAgy = (version: string) => `#!/usr/bin/env node
const fs = require("node:fs");
const NL = String.fromCharCode(10);
if (process.argv[2] === "--version") {
  process.stdout.write("${version}" + NL);
  process.exit(0);
}
if (process.env.FAKE_AGY_FAIL && fs.existsSync(process.env.FAKE_AGY_FAIL)) process.exit(1);
fs.appendFileSync(process.env.FAKE_AGY_LOG, process.pid + NL);
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + NL);
function handle(message) {
  if (message.id === undefined) return;
  if (message.method === "initialize")
    return write({ id: message.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
  if (message.method === "session/new")
    return write({ id: message.id, result: {
      sessionId: "s-" + message.id,
      models: { availableModels: [{ modelId: "gemini-fake", name: "Gemini Fake" }], currentModelId: "gemini-fake" },
    } });
  write({ id: message.id, result: {} });
}
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf(NL)) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
});
setInterval(() => {}, 1000);
`;

export async function installFakeAgy(root: string, version: string): Promise<string> {
  const executable = join(root, "agy", version, "bin", "antigravity");
  await mkdir(join(root, "agy", version, "bin"), { recursive: true });
  await writeFile(executable, fakeAgy(version));
  await chmod(executable, 0o755);
  return executable;
}

export const antigravityRuntime = (
  store: AgentStore,
  root: string,
  options: {
    executable: string;
    on?: readonly AgentProviderId[];
    hooks?: Partial<ProviderHooks>;
    idleRelease?: ProviderIdleRelease;
  },
) =>
  new ProviderRuntime({
    offProviders: BUILT_IN_PROVIDER_DRIVERS.map((driver) => driver.id).filter(
      (id) => !(options.on ?? ["antigravity"]).includes(id),
    ),
    conversation: new ConversationRuntime(
      store,
      () => undefined,
      () => store.list(),
    ),
    hooks: { ...idleProviderHooks(root), ...options.hooks },
    emit: () => undefined,
    emitError: () => undefined,
    requestTimeoutMs: 5_000,
    ...(options.idleRelease ? { idleRelease: options.idleRelease } : {}),
    preferredProvider: "antigravity",
    clientFactory: null,
    bundledExecutables: { antigravity: options.executable },
    credentials: { ...NO_PROVIDER_CREDENTIALS, providerTempDirectory: join(root, "temp") },
    redactMcp: (text) => text,
  });

export async function killLogged(log: string): Promise<void> {
  const pids = (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean).map(Number);
  for (const pid of pids) {
    try {
      process.kill(pid);
    } catch {}
  }
}
