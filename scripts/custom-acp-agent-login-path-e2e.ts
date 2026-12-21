import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { redactText } from "@openbot/logging";
import { Effect } from "effect";
import { runInLoginShell } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { decodeModelListResponse } from "../src/backend/protocol";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { createCustomAgentChanges } from "../src/main/custom-agent-changes";
import { CustomAgentStore } from "../src/main/custom-agent-store";
import { prepareLoginShell, stopClients, xorCipher } from "./provider-fakes/host";

const interpreter = "openbot-login-path-node";
const sandbox = await mkdtemp(join(tmpdir(), "openbot-login-path-e2e-"));
const result: { passed: boolean; check?: unknown; models?: unknown; error?: string } = { passed: false };

async function installAgent() {
  const home = join(sandbox, "home");
  const bin = join(home, "tools");
  await mkdir(bin, { recursive: true });
  const executable = join(bin, interpreter);
  await symlink(process.execPath, executable);
  const environment = `export PATH=${JSON.stringify(bin)}:"$PATH"\n`;
  await prepareLoginShell(home, environment, process.env.LOGIN_PATH_CONTROL ? bin : undefined);

  const found = await runCauseEffect(runInLoginShell(`command -v ${interpreter}`));
  assert.ok(found.trim().endsWith(`/tools/${interpreter}`), "Precondition: the login shell finds the interpreter.");
  const command = join(sandbox, "fake-acp-agent");
  const support = resolve(import.meta.dirname, "provider-fakes/acp-agent.ts");
  await writeFile(
    command,
    `#!/usr/bin/env ${interpreter}
import { serveFakeAcpAgent } from ${JSON.stringify(support)};
serveFakeAcpAgent({
  initialize(request, peer) {
    const agentInfo = { name: "fake", version: "1.0.0" };
    peer.reply(request, { agentInfo, protocolVersion: 1, agentCapabilities: {} });
  },
  "session/new"(request, peer) {
    const availableModels = [{ name: "Fast", modelId: "fast" }];
    peer.reply(request, { sessionId: "s-1", models: { currentModelId: "fast", availableModels } });
  }
});
`,
    { mode: 0o755 },
  );
  return { command, args: [], env: [] };
}

async function verify() {
  const settings = await installAgent();
  const store = new CustomAgentStore({ cipher: xorCipher, path: join(sandbox, "custom-agents.json") });
  await runCauseEffect(store.load());
  await runCauseEffect(store.save({ ...settings, id: "alpha", name: "Alpha", usagePrompt: null }));
  const unused = () => Effect.die(new Error("Check agent changes no agent."));
  const changes = createCustomAgentChanges({
    service: {
      saveCustomAgent: unused,
      removeCustomAgent: unused,
      reloadCustomAgents: unused,
      customAgentUsage: unused,
    },
    customAgents: store,
  });
  const check = await runCauseEffect(changes.check(settings));
  result.check = check;
  assert.equal(check.agentName, "fake", "Check agent starts the agent.");

  const driver = requireProviderDriver("acp");
  const cli = await runCauseEffect(driver.resolveCli());
  const client = driver.createClient(
    cli,
    20_000,
    {
      customAgents: () => store.configs(),
      customProviders: () => [],
      apiKey: () => null,
      mcpServers: () => [],
    },
    undefined,
  );
  try {
    client.start();
    result.models = await runCauseEffect(client.request("model/list", {}, (response) => response));
    const { data } = decodeModelListResponse(result.models);
    assert.ok(
      data.some(({ model }) => model === "alpha/fast"),
      "The agent lists its model.",
    );
  } finally {
    await stopClients([client]);
  }
}

try {
  await verify();
  result.passed = true;
} catch (failure) {
  result.error = redactText(failure instanceof Error ? failure.message : String(failure)).replaceAll(
    sandbox,
    "[private-root]",
  );
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
const directory = resolve(import.meta.dirname, "../.openbot-build/custom-acp-agent-login-path-e2e");
await mkdir(directory, { recursive: true });
const json = JSON.stringify(result, null, 2).concat("\n");
await writeFile(join(directory, "report.json"), json);
process.stdout.write(json);
process.exit(result.passed ? 0 : 1);
