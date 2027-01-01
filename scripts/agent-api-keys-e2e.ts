import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type { AgentEvent, ConversationSnapshot } from "@openbot/contracts/ipc";
import { UI_API_KEY_SCOPE_FIELD_ID, type UiBlockSpec, uiBlockAnswersFromResponse } from "@openbot/contracts/ui-blocks";
import { redactPostText, redactText } from "@openbot/logging";
import { Effect } from "effect";

import {
  questionPromptMessageId,
  reduceThreadWaits,
  requestWaitOf,
} from "../apps/mobile/src/features/workspace/model/thread-waits";
import { buildAttentionQueue } from "../src/backend/agent/attention-queue";
import { AttentionRegistry, type PromptResponder } from "../src/backend/agent/attention-registry";
import { API_KEY_FIELD_ID, API_KEY_SCOPE_AGENT, apiKeyFormSpec } from "../src/backend/agent/prompts";
import { discoverTools, withCatalogTools } from "../src/backend/agent/tool-catalog";
import { AgentApiKeys } from "../src/backend/agent-api-keys";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MISSING_KEY_FOLDER_RULE } from "../src/backend/missing-key-folder-rule";
import { OPENBOT_DYNAMIC_TOOLS, requestApiKeyToolSchema } from "../src/backend/openbot-tools";
import { PasswordVaultError } from "../src/backend/password-vault";
import type { RequestId } from "../src/backend/protocol";
import { decodeVaultSaveInput } from "../src/main/vault-inputs";
import { VaultService } from "../src/main/vault-service";
import { VaultStore } from "../src/main/vault-store";
import { makeResultStep, type ResultStep } from "./e2e-report";
import { idleAttentionOptions } from "./provider-fakes/host";

const runTool = promisify(execFile);
const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-api-keys-e2e");
const AGENT = "agent-1";
const THREAD = "thread-1";
const AGENT_IN_VAULT = { id: AGENT, name: "Coder" };
const KEY = "e2e-key-value-4be1c0d7";
const NEW_KEY = "e2e-key-replaced-77c1a0b2";
const VAULT_KEY = "e2e-vault-key-5d0e9a41";
const NEW_VAULT_KEY = "e2e-vault-key-changed-c3f8";
const SHARED_KEY_NOTE =
  "This is your own key. The Vault also has a key with this name for all agents, which only the user can delete, in Server settings > Vault: remove_api_key never deletes it. If the user wants this name removed and did not say which of the two keys, ask before you call remove_api_key: a deleted key cannot be restored.";
const REVERSING_CIPHER = {
  encrypt: (value: string) => Buffer.from(value, "utf8").reverse(),
  decrypt: (value: Buffer) => Buffer.from(value).reverse().toString("utf8"),
};
const MEMBER: PromptResponder = { sender: { id: "member-1", name: "Mia" }, privileged: false };
const ADMIN: PromptResponder = { sender: { id: "admin-1", name: "Ada" }, privileged: true };

class RecordingClient extends CodexAppServerClient {
  readonly answers = new Map<RequestId, string>();

  override get running(): boolean {
    return true;
  }

  override respond(id: RequestId, result: unknown): void {
    this.answers.set(id, JSON.stringify(result));
  }
}

class AnsweredClient extends RecordingClient {
  readonly #waiters = new Map<RequestId, () => void>();

  override respond(id: RequestId, result: unknown): void {
    super.respond(id, result);
    this.#waiters.get(id)?.();
    this.#waiters.delete(id);
  }

  async answered(id: RequestId): Promise<string | undefined> {
    if (this.answers.has(id)) return this.answers.get(id);
    const giveUp = new AbortController();
    const answer = new Promise<string | undefined>((done) => this.#waiters.set(id, () => done(this.answers.get(id))));
    const noAnswer = delay(5_000, undefined, { signal: giveUp.signal }).catch(() => undefined);
    try {
      return await Promise.race([answer, noAnswer]);
    } finally {
      giveUp.abort();
      this.#waiters.delete(id);
    }
  }
}

interface AgentAnswer {
  status: string;
  blockId?: string;
  name?: string;
  path?: string;
  source?: string;
  next?: string;
}

function agentAnswer(raw: string | undefined): AgentAnswer {
  assert.ok(raw, "OpenBot did not answer the agent");
  const parsed: { contentItems?: Array<{ text?: string }> } = JSON.parse(raw);
  const text = parsed.contentItems?.[0]?.text;
  assert.ok(text, "the answer has no text");
  return JSON.parse(text);
}

const root = await mkdtemp(join(tmpdir(), "openbot-api-keys-e2e-"));
const apiKeys = new AgentApiKeys(join(root, "agent-api-keys"));
const client = new RecordingClient("/nonexistent/codex");
const snapshot: ConversationSnapshot = {
  agentId: AGENT,
  threadId: THREAD,
  activeTurnId: null,
  revision: 0,
  messages: [],
};
const events: AgentEvent[] = [];
const registryHost = {
  ...idleAttentionOptions,
  conversation: {
    agentForThread: (threadId: string) => (threadId === THREAD ? AGENT : undefined),
    publicThreadId: (_agentId: string, threadId: string) => threadId,
    ensureSnapshot: () => snapshot,
    emitConversation: () => {
      snapshot.revision += 1;
    },
  },
  emit: (event: AgentEvent) => events.push(event),
};
const registry = new AttentionRegistry({ ...registryHost, apiKeys });

async function openVault(name: string) {
  const vault = new VaultService({
    store: new VaultStore(join(root, `openbot-vault-${name}.json`), REVERSING_CIPHER),
    canPersist: () => true,
  });
  await Effect.runPromise(vault.load());
  return vault;
}

async function vaultRegistry(name: string) {
  const vault = await openVault(name);
  const keys = new AgentApiKeys(join(root, `${name}-api-keys`), vault.items);
  const registry = new AttentionRegistry({
    ...registryHost,
    apiKeys: keys,
    vaultItems: vault.items,
    agentName: () => "Coder",
  });
  return { vault, keys, registry };
}

let nextRequest = 1;

function requestKey(args: unknown, turnId: string) {
  const parsed = requestApiKeyToolSchema.parse(args);
  const spec = apiKeyFormSpec(parsed);
  assert.ok(spec, "the router would refuse this form");
  const id = nextRequest++;
  registry.surfaceUiBlock(
    client,
    { id, method: "item/tool/call", params: { threadId: THREAD, turnId } },
    { blockId: `block-${id}`, spec, apiKey: { name: parsed.name } },
  );
  return { id, spec };
}

function surfaceKeyForm(
  forms: AttentionRegistry,
  agent: RecordingClient,
  name: string,
  title: string,
  turnId: string,
  answerBeforeMs?: number,
) {
  const spec = apiKeyFormSpec({ name, title, vault: true });
  assert.ok(spec?.type === "form", "the router would refuse this form");
  const id = nextRequest++;
  const params = { threadId: THREAD, turnId };
  forms.surfaceUiBlock(
    agent,
    { id, method: "item/tool/call", params, ...(answerBeforeMs === undefined ? {} : { answerBeforeMs }) },
    { blockId: `block-${id}`, spec, apiKey: { name, vault: true } },
  );
  return { id, spec };
}

const submitted = (spec: UiBlockSpec, value: string) =>
  uiBlockAnswersFromResponse(spec, { actionId: "submit", values: { [API_KEY_FIELD_ID]: value } });

function answer(requestId: number, answers: Record<string, string[]>, responder?: PromptResponder) {
  return runCauseEffect(registry.respondToPrompt({ requestId, answers }, responder));
}

function vaultRefusal(text: RegExp): (error: unknown) => boolean {
  return (error) => error instanceof Error && error.cause instanceof Error && text.test(error.cause.message);
}

const steps: ResultStep[] = [];
const step = makeResultStep(steps);

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

try {
  await step("before the save, no redaction rule masks the test keys", () => {
    for (const value of [KEY, NEW_KEY]) assert.equal(redactText(value), value);
  });

  await step("the tool refuses a name that is not a variable name", () => {
    for (const name of ["openai_key", "../KEY", "1KEY", "KEY-1", "A".repeat(65)])
      assert.equal(requestApiKeyToolSchema.safeParse({ name, title: "Key" }).success, false, name);
  });

  await step("the form has one required secret field labelled with the name", () => {
    const spec = apiKeyFormSpec({ name: "OPENAI_API_KEY", title: "OpenAI API key", placeholder: "sk-…" });
    assert.ok(spec?.type === "form");
    assert.deepEqual(spec.fields, [
      {
        id: API_KEY_FIELD_ID,
        kind: "text",
        label: "OPENAI_API_KEY",
        required: true,
        secret: true,
        placeholder: "sk-…",
      },
    ]);
  });

  await step("a member saves the key", async () => {
    const { id, spec } = requestKey({ name: "OPENAI_API_KEY", title: "OpenAI API key" }, "turn-1");
    assert.deepEqual(await Effect.runPromise(apiKeys.list(AGENT)), []);
    await answer(id, submitted(spec, KEY), MEMBER);
    const result = agentAnswer(client.answers.get(id));
    const path = join(root, "agent-api-keys", AGENT, "OPENAI_API_KEY");
    assert.deepEqual(result, { status: "saved", blockId: `block-${id}`, name: "OPENAI_API_KEY", path });
    return { result };
  });

  await step("the key is in a private file and nowhere the agent or a client reads", async () => {
    const path = join(root, "agent-api-keys", AGENT, "OPENAI_API_KEY");
    assert.equal(await readFile(path, "utf8"), KEY);
    const mode = (await stat(path)).mode & 0o777;
    const folderMode = (await stat(join(root, "agent-api-keys", AGENT))).mode & 0o777;
    if (process.platform !== "win32") {
      assert.equal(mode, 0o600);
      assert.equal(folderMode, 0o700);
    }
    for (const raw of client.answers.values()) assert.ok(!raw.includes(KEY), "the key is in a tool result");
    assert.ok(!JSON.stringify(events).includes(KEY), "the key is in an event");
    assert.ok(!JSON.stringify(snapshot).includes(KEY), "the key is in the stored conversation");
    const message = snapshot.messages.find((candidate) => candidate.uiBlock?.blockId === "block-1");
    assert.equal(message?.uiBlock?.state.status, "answered");
    assert.equal(message?.uiBlock?.apiKey, undefined);
    return { mode: mode.toString(8), folderMode: folderMode.toString(8) };
  });

  await step("the saved key is masked in log text", () => {
    assert.ok(!redactText(`curl -H "Authorization: Bearer ${KEY}"`).includes(KEY));
  });

  await step("an admin replaces the key, and the pasted spaces are not saved", async () => {
    const { id, spec } = requestKey({ name: "OPENAI_API_KEY", title: "New OpenAI API key" }, "turn-2");
    await answer(id, submitted(spec, `  ${NEW_KEY}\t`), ADMIN);
    assert.equal(agentAnswer(client.answers.get(id)).status, "saved");
    assert.equal(await readFile(join(root, "agent-api-keys", AGENT, "OPENAI_API_KEY"), "utf8"), NEW_KEY);
  });

  await step("a skip saves nothing and returns no value", async () => {
    const skipped = requestKey({ name: "STRIPE_API_KEY", title: "Stripe key" }, "turn-3");
    await answer(skipped.id, {});
    const result = agentAnswer(client.answers.get(skipped.id));
    assert.deepEqual(Object.keys(result).sort(), ["blockId", "next", "status"]);
    assert.equal(result.status, "skipped");
    assert.equal(result.blockId, `block-${skipped.id}`);
    assert.match(String(result.next), /Do not call request_api_key for this key again in this turn/);
    assert.match(
      String(result.next),
      /In later turns, call it only after the user says that they want to give the key/,
    );
    const names = (await Effect.runPromise(apiKeys.list(AGENT))).map((key) => key.name);
    assert.deepEqual(names, ["OPENAI_API_KEY"]);
  });

  await step("a member can skip, so the turn does not wait for an owner", async () => {
    const skipped = requestKey({ name: "STRIPE_API_KEY", title: "Stripe key" }, "turn-5");
    await answer(skipped.id, {}, MEMBER);
    assert.equal(agentAnswer(client.answers.get(skipped.id)).status, "skipped");
    const names = (await Effect.runPromise(apiKeys.list(AGENT))).map((key) => key.name);
    assert.deepEqual(names, ["OPENAI_API_KEY"]);
  });

  await step("an expired form saves nothing", async () => {
    const { id } = requestKey({ name: "GITHUB_TOKEN", title: "GitHub token" }, "turn-4");
    registry.cancelRequest(client, id);
    assert.equal(agentAnswer(client.answers.get(id)).status, "expired");
    const names = (await Effect.runPromise(apiKeys.list(AGENT))).map((key) => key.name);
    assert.deepEqual(names, ["OPENAI_API_KEY"]);
  });

  await step("a key saved before a restart is masked once OpenBot registers the saved keys", async () => {
    const earlier = "e2e-key-saved-before-restart-91d2";
    await mkdir(join(root, "agent-api-keys", "agent-2"), { recursive: true, mode: 0o700 });
    await writeFile(join(root, "agent-api-keys", "agent-2", "ANTHROPIC_API_KEY"), earlier, { mode: 0o600 });
    assert.ok(redactText(earlier).includes(earlier));
    await Effect.runPromise(new AgentApiKeys(join(root, "agent-api-keys")).registerSaved());
    assert.ok(!redactText(earlier).includes(earlier));
  });

  await step("remove deletes one key, and removeAgent deletes the agent's folder", async () => {
    assert.equal(await Effect.runPromise(apiKeys.remove(AGENT, "OPENAI_API_KEY")), true);
    assert.equal(await Effect.runPromise(apiKeys.remove(AGENT, "OPENAI_API_KEY")), false);
    assert.deepEqual(await Effect.runPromise(apiKeys.list(AGENT)), []);
    await Effect.runPromise(apiKeys.removeAgent("agent-2"));
    await assert.rejects(stat(join(root, "agent-api-keys", "agent-2")));
    await assert.rejects(Effect.runPromise(apiKeys.list("../agent-1")));
  });

  await step(
    "a Vault key reaches only the agents that can use it, an old agent key moves into the Vault, and a Vault change follows",
    async () => {
      const keyRoot = join(root, "agent-api-keys");
      const vaultFolder = join(keyRoot, ".vault");
      await mkdir(join(keyRoot, "agent-3"), { recursive: true, mode: 0o700 });
      await writeFile(join(keyRoot, "agent-3", "OPENAI_API_KEY"), `${KEY}\n`, { mode: 0o600 });
      await mkdir(vaultFolder, { recursive: true, mode: 0o700 });
      const handPlacedKey = join(vaultFolder, "GOOGLE_SA_E2E_JSON");
      await writeFile(handPlacedKey, "e2e-hand-placed-service-account");
      const vault = await openVault("v1");
      const keys = new AgentApiKeys(keyRoot, vault.items);
      let synced: Promise<void> = Promise.resolve();
      vault.onChanged(() => {
        synced = Effect.runPromise(keys.syncVault());
      });
      const saveKey = async (id: string | null, name: string, key: string, agents?: string[] | null) => {
        await Effect.runPromise(
          vault.save({ kind: "apiKey", id, name, notes: "", key, ...(agents === undefined ? {} : { agents }) }),
        );
        await synced;
        return (
          vault
            .state()
            .items.find(
              (item) =>
                item.kind === "apiKey" &&
                item.name === name &&
                (id === null ? JSON.stringify(item.agents) === JSON.stringify(agents ?? undefined) : item.id === id),
            )?.id ?? ""
        );
      };
      await Effect.runPromise(keys.registerSaved());
      await Effect.runPromise(keys.syncVault());
      const ownPath = join(keyRoot, "agent-3", "OPENAI_API_KEY");
      const links = process.platform !== "win32";
      if (links) {
        assert.ok((await lstat(ownPath)).isSymbolicLink(), "the old key file is not a link");
        assert.equal(await readFile(ownPath, "utf8"), KEY);
      } else assert.equal(await readFile(ownPath, "utf8"), KEY);
      assert.equal(await readFile(handPlacedKey, "utf8"), "e2e-hand-placed-service-account");
      const moved = vault.state().items.find((item) => item.kind === "apiKey" && item.name === "OPENAI_API_KEY");
      assert.deepEqual(moved?.agents, ["agent-3"]);
      assert.equal(vault.state().agentScope, true);
      const githubId = await saveKey(null, "GITHUB_TOKEN", VAULT_KEY);
      await saveKey(null, "OPENAI_API_KEY", "e2e-vault-openai-key-31b0");
      await assert.rejects(stat(join(vaultFolder, AGENT)));
      const listed = await Effect.runPromise(keys.list("agent-3"));
      assert.deepEqual(listed, [
        { name: "GITHUB_TOKEN", path: join(vaultFolder, "agent-3", "GITHUB_TOKEN"), source: "vault" },
        { name: "OPENAI_API_KEY", path: join(vaultFolder, "agent-3", "OPENAI_API_KEY"), note: SHARED_KEY_NOTE },
      ]);
      assert.equal(await readFile(join(vaultFolder, "agent-3", "OPENAI_API_KEY"), "utf8"), KEY);
      assert.equal(await readFile(join(vaultFolder, "agent-3", "GITHUB_TOKEN"), "utf8"), VAULT_KEY);
      assert.equal(await readFile(join(vaultFolder, "GITHUB_TOKEN"), "utf8"), VAULT_KEY);
      assert.equal(await readFile(join(vaultFolder, "OPENAI_API_KEY"), "utf8"), "e2e-vault-openai-key-31b0");
      await rm(join(vaultFolder, "GITHUB_TOKEN"));
      await Effect.runPromise(keys.syncVault());
      assert.equal(await readFile(join(vaultFolder, "GITHUB_TOKEN"), "utf8"), VAULT_KEY);
      const emptiedRoot = join(root, "emptied-api-keys");
      await mkdir(join(emptiedRoot, ".vault"), { recursive: true, mode: 0o700 });
      await Effect.runPromise(new AgentApiKeys(emptiedRoot, vault.items).syncVault());
      assert.equal(await readFile(join(emptiedRoot, ".vault", "GITHUB_TOKEN"), "utf8"), VAULT_KEY);
      const freshRoot = join(root, "fresh-api-keys");
      await Effect.runPromise(new AgentApiKeys(freshRoot, vault.items).syncVault());
      await assert.rejects(stat(join(freshRoot, ".vault")));
      if (links) {
        await saveKey(moved?.id ?? null, "OPENAI_API_KEY", NEW_KEY, ["agent-3"]);
        assert.equal(await readFile(ownPath, "utf8"), NEW_KEY);
        await rm(ownPath);
        await rm(join(vaultFolder, "agent-3"), { recursive: true });
        const stoppedLink = `${ownPath}.0f8e6a52-3c1d-4b7e-9a20-5d6c7b8e9f10.tmp`;
        await symlink(join("..", ".vault", "agent-3", "OPENAI_API_KEY"), stoppedLink);
        await Effect.runPromise(keys.syncVault());
        assert.ok((await lstat(ownPath)).isSymbolicLink());
        assert.equal(await readFile(ownPath, "utf8"), NEW_KEY);
        await assert.rejects(lstat(stoppedLink));
        await writeFile(join(keyRoot, "agent-3", "notes.txt"), "e2e-agent-notes");
        await symlink("notes.txt", join(keyRoot, "agent-3", "LINEAR_API_KEY"));
        await Effect.runPromise(keys.save({ id: "agent-3", name: undefined }, "LINEAR_API_KEY", VAULT_KEY));
        await synced;
        assert.equal(await readFile(join(keyRoot, "agent-3", "LINEAR_API_KEY"), "utf8"), VAULT_KEY);
        assert.equal(await readFile(join(keyRoot, "agent-3", "notes.txt"), "utf8"), "e2e-agent-notes");
        assert.equal(await Effect.runPromise(keys.remove("agent-3", "LINEAR_API_KEY")), true);
        await synced;
        await assert.rejects(lstat(join(keyRoot, "agent-3", "LINEAR_API_KEY")));
        const deletedId = await saveKey(null, "SENTRY_TOKEN", VAULT_KEY, ["agent-3"]);
        await Effect.runPromise(keys.syncVault());
        assert.ok((await lstat(join(keyRoot, "agent-3", "SENTRY_TOKEN"))).isSymbolicLink());
        await Effect.runPromise(vault.delete(deletedId));
        await synced;
        await assert.rejects(lstat(join(keyRoot, "agent-3", "SENTRY_TOKEN")));
        const sharedId = await saveKey(null, "LINEAR_API_KEY", VAULT_KEY, ["agent-3"]);
        await Effect.runPromise(keys.syncVault());
        assert.ok((await lstat(join(keyRoot, "agent-3", "LINEAR_API_KEY"))).isSymbolicLink());
        await saveKey(sharedId, "LINEAR_API_KEY", VAULT_KEY, null);
        await assert.rejects(lstat(join(keyRoot, "agent-3", "LINEAR_API_KEY")));
        await Effect.runPromise(vault.delete(sharedId));
        await synced;
        await saveKey(moved?.id ?? null, "OPENAI_API_KEY", KEY, ["agent-3"]);
      }
      if (process.platform !== "win32") {
        assert.equal((await stat(join(vaultFolder, "GITHUB_TOKEN"))).mode & 0o777, 0o600);
        assert.equal((await stat(join(vaultFolder, "agent-3", "GITHUB_TOKEN"))).mode & 0o777, 0o600);
        assert.equal((await stat(join(vaultFolder, "agent-3"))).mode & 0o777, 0o700);
      }
      assert.ok(!JSON.stringify(listed).includes(VAULT_KEY), "the Vault key is in the list result");
      assert.ok(!redactText(`token ${VAULT_KEY}`).includes(VAULT_KEY), "the Vault key is not masked in logs");
      const forOther = await Effect.runPromise(keys.list(AGENT));
      assert.deepEqual(
        forOther.map((key) => [key.name, key.source]),
        [
          ["GITHUB_TOKEN", "vault"],
          ["OPENAI_API_KEY", "vault"],
        ],
      );
      assert.equal(
        await readFile(join(vaultFolder, AGENT, "OPENAI_API_KEY"), "utf8"),
        "e2e-vault-openai-key-31b0",
        "another agent reads the key for this agent only",
      );
      const notionId = await saveKey(null, "NOTION_TOKEN", "e2e-notion-key-a91e", [AGENT]);
      assert.equal(await readFile(join(vaultFolder, AGENT, "NOTION_TOKEN"), "utf8"), "e2e-notion-key-a91e");
      assert.deepEqual(
        (await Effect.runPromise(keys.list("agent-3"))).map((key) => key.name),
        ["GITHUB_TOKEN", "OPENAI_API_KEY"],
      );
      await assert.rejects(stat(join(vaultFolder, "agent-3", "NOTION_TOKEN")));
      await assert.rejects(stat(join(vaultFolder, "NOTION_TOKEN")), "a key for a chosen agent is on the shared path");
      await assert.rejects(
        Effect.runPromise(
          vault.save({ kind: "apiKey", id: null, name: "NOTION_TOKEN", notes: "", key: "x", agents: [AGENT] }),
        ),
        vaultRefusal(/An agent that you chose has an API key with this variable name already/u),
      );
      await assert.rejects(
        Effect.runPromise(vault.save({ kind: "apiKey", id: null, name: "GITHUB_TOKEN", notes: "", key: "x" })),
        vaultRefusal(/The Vault has an API key with this variable name already/u),
      );
      await saveKey(notionId, "NOTION_TOKEN", "e2e-notion-key-a91e", ["agent-3"]);
      await assert.rejects(stat(join(vaultFolder, AGENT, "NOTION_TOKEN")));
      assert.equal(await readFile(join(vaultFolder, "agent-3", "NOTION_TOKEN"), "utf8"), "e2e-notion-key-a91e");
      const handPlaced = join(vaultFolder, AGENT, "AuthKey_E2E.p8");
      const handPlacedAgentKey = join(vaultFolder, AGENT, "APP_STORE_E2E_KEY");
      const stoppedWrite = join(vaultFolder, AGENT, "GITHUB_TOKEN.0f8e6a52-3c1d-4b7e-9a20-5d6c7b8e9f10.tmp");
      const stoppedRecord = join(vaultFolder, AGENT, ".openbot-keys.0f8e6a52-3c1d-4b7e-9a20-5d6c7b8e9f10.tmp");
      await writeFile(handPlaced, "e2e-hand-placed-private-key");
      await writeFile(handPlacedAgentKey, "e2e-hand-placed-agent-key");
      await mkdir(join(vaultFolder, AGENT, "notes"));
      await writeFile(stoppedWrite, "e2e-partial");
      await writeFile(stoppedRecord, "e2e-partial");
      await saveKey(githubId, "GITHUB_TOKEN", NEW_VAULT_KEY);
      assert.equal(await readFile(join(vaultFolder, AGENT, "GITHUB_TOKEN"), "utf8"), NEW_VAULT_KEY);
      assert.equal(await readFile(join(vaultFolder, "agent-3", "GITHUB_TOKEN"), "utf8"), NEW_VAULT_KEY);
      assert.equal(await readFile(join(vaultFolder, "GITHUB_TOKEN"), "utf8"), NEW_VAULT_KEY);
      await assert.rejects(stat(stoppedWrite));
      await assert.rejects(stat(stoppedRecord));
      await Effect.runPromise(vault.delete(githubId));
      await synced;
      await assert.rejects(stat(join(vaultFolder, "GITHUB_TOKEN")));
      await assert.rejects(stat(join(vaultFolder, AGENT, "GITHUB_TOKEN")));
      await assert.rejects(stat(join(vaultFolder, "agent-3", "GITHUB_TOKEN")));
      assert.equal(await Effect.runPromise(keys.remove("agent-3", "OPENAI_API_KEY")), true);
      await assert.rejects(lstat(ownPath));
      assert.equal(
        await readFile(join(vaultFolder, "agent-3", "OPENAI_API_KEY"), "utf8"),
        "e2e-vault-openai-key-31b0",
        "the key for every agent comes back after the agent's own key goes",
      );
      assert.equal(await Effect.runPromise(keys.remove("agent-3", "OPENAI_API_KEY")), false);
      await writeFile(join(root, "openbot-vault-v1.json"), "not json");
      await Effect.runPromise(vault.load());
      await Effect.runPromise(keys.syncVault());
      await assert.rejects(stat(join(vaultFolder, AGENT, "OPENAI_API_KEY")));
      await assert.rejects(stat(join(vaultFolder, "OPENAI_API_KEY")));
      await assert.rejects(stat(join(vaultFolder, "agent-3", "NOTION_TOKEN")));
      assert.equal(await readFile(handPlaced, "utf8"), "e2e-hand-placed-private-key");
      assert.equal(await readFile(handPlacedAgentKey, "utf8"), "e2e-hand-placed-agent-key");
      assert.equal(await readFile(handPlacedKey, "utf8"), "e2e-hand-placed-service-account");
      assert.ok((await stat(join(vaultFolder, AGENT, "notes"))).isDirectory());
      assert.deepEqual(await Effect.runPromise(keys.list("agent-3")), []);
      const plain = await Effect.runPromise(keys.save({ id: "agent-3", name: undefined }, "PLAIN_TOKEN", KEY));
      assert.deepEqual(plain, { name: "PLAIN_TOKEN", path: join(keyRoot, "agent-3", "PLAIN_TOKEN") });
      await Effect.runPromise(keys.removeAgent("agent-3"));
      await assert.rejects(stat(join(keyRoot, "agent-3")));
      await assert.rejects(stat(join(vaultFolder, "agent-3")));
    },
  );

  await step("a key for chosen agents reaches each of them before they list their keys (#46826)", async () => {
    const keyRoot = join(root, "chosen-api-keys");
    const vault = await openVault("chosen");
    const keys = new AgentApiKeys(keyRoot, vault.items);
    let agentIds = ["agent-1", "agent-2", "agent-3"];
    const folderOf = (agentId: string) => join(keyRoot, ".vault", agentId);
    const fileOf = (agentId: string) => join(folderOf(agentId), "SERVICE_TOKEN");
    const save = async (agents: string[] | null, key = VAULT_KEY) => {
      const id = vault.state().items.find((item) => item.kind === "apiKey" && item.name === "SERVICE_TOKEN")?.id;
      await Effect.runPromise(
        vault.save({ kind: "apiKey", id: id ?? null, name: "SERVICE_TOKEN", notes: "", key, agents }),
      );
      await Effect.runPromise(keys.syncVault(agentIds));
    };
    await save(null);
    await assert.rejects(stat(join(keyRoot, ".vault")), "a key for all agents made a key folder");
    await save(["agent-1", "agent-2", "agent-gone"]);
    for (const agentId of ["agent-1", "agent-2"]) {
      assert.equal(await readFile(fileOf(agentId), "utf8"), VAULT_KEY);
      if (process.platform !== "win32") assert.equal((await stat(fileOf(agentId))).mode & 0o777, 0o600);
    }
    await assert.rejects(stat(folderOf("agent-3")), "an agent that is not chosen has a key folder");
    await assert.rejects(stat(folderOf("agent-gone")), "a deleted agent has a key folder");
    await assert.rejects(stat(join(keyRoot, ".vault", "SERVICE_TOKEN")), "a chosen key is on the shared path");
    await save(["agent-2", "agent-3"], NEW_VAULT_KEY);
    await assert.rejects(stat(fileOf("agent-1")), "an agent that is no longer chosen keeps the key");
    for (const agentId of ["agent-2", "agent-3"]) assert.equal(await readFile(fileOf(agentId), "utf8"), NEW_VAULT_KEY);

    await rm(join(keyRoot, ".vault"), { recursive: true });
    await mkdir(join(keyRoot, ".vault"));
    await writeFile(folderOf("agent-2"), "a file blocks this key folder");
    await Effect.runPromise(new AgentApiKeys(keyRoot, vault.items).syncVault(agentIds));
    assert.equal(await readFile(fileOf("agent-3"), "utf8"), NEW_VAULT_KEY, "one failed agent stopped the others");
    await rm(folderOf("agent-2"));

    await Effect.runPromise(keys.removeAgent("agent-3"));
    await Effect.runPromise(keys.syncVault(agentIds));
    await assert.rejects(stat(folderOf("agent-3")), "a key folder came back while the agent was being deleted");
    await Effect.runPromise(keys.keepAgent("agent-3"));
    assert.equal(await readFile(fileOf("agent-3"), "utf8"), NEW_VAULT_KEY, "an agent that stays got no key file");
    await Effect.runPromise(keys.removeAgent("agent-3"));
    agentIds = ["agent-1", "agent-2"];
    await Effect.runPromise(new AgentApiKeys(keyRoot, vault.items).syncVault(agentIds));
    await assert.rejects(stat(folderOf("agent-3")), "a key folder of a deleted agent came back at start");
    assert.equal(await readFile(fileOf("agent-2"), "utf8"), NEW_VAULT_KEY);
  });

  await step("where the system refuses a link, a copy of the Vault key stays at the old path (#10240)", async () => {
    const keyRoot = join(root, "copied-api-keys");
    const folder = join(keyRoot, "agent-5");
    const oldPath = join(folder, "OPENAI_API_KEY");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(oldPath, `${KEY}\n`, { mode: 0o600 });
    const vault = await openVault("copied");
    const refuseLink = () =>
      Promise.reject(Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" }));
    const keys = new AgentApiKeys(keyRoot, vault.items, refuseLink);
    let synced: Promise<void> = Promise.resolve();
    vault.onChanged(() => {
      synced = Effect.runPromise(keys.syncVault());
    });
    const ownKey = () => vault.state().items.find((item) => item.kind === "apiKey" && item.name === "OPENAI_API_KEY");
    await Effect.runPromise(keys.syncVault());
    await synced;
    assert.deepEqual(ownKey()?.agents, ["agent-5"]);
    assert.ok((await lstat(oldPath)).isFile());
    assert.equal(await readFile(oldPath, "utf8"), KEY);
    const listed = await Effect.runPromise(keys.list("agent-5"));
    assert.deepEqual(listed, [{ name: "OPENAI_API_KEY", path: join(keyRoot, ".vault", "agent-5", "OPENAI_API_KEY") }]);
    await Effect.runPromise(
      vault.save({
        kind: "apiKey",
        id: ownKey()?.id ?? null,
        name: "OPENAI_API_KEY",
        notes: "",
        key: NEW_KEY,
        agents: ["agent-5"],
      }),
    );
    await synced;
    assert.equal(await readFile(oldPath, "utf8"), NEW_KEY);
    await Effect.runPromise(keys.syncVault());
    assert.equal(vault.items.apiKeys("agent-5").find((key) => key.name === "OPENAI_API_KEY")?.value, NEW_KEY);
    await rm(oldPath);
    await rm(join(folder, ".openbot-keys"));
    const stoppedCopy = `${oldPath}.0f8e6a52-3c1d-4b7e-9a20-5d6c7b8e9f10.tmp`;
    await writeFile(stoppedCopy, "e2e-partial");
    await Effect.runPromise(keys.syncVault());
    assert.equal(await readFile(oldPath, "utf8"), NEW_KEY);
    await assert.rejects(stat(stoppedCopy));
    if (process.platform !== "win32") assert.equal((await stat(oldPath)).mode & 0o777, 0o600);
    await writeFile(join(folder, "notes.txt"), "e2e-agent-notes");
    await Effect.runPromise(keys.save({ id: "agent-5", name: undefined }, "LINEAR_API_KEY", VAULT_KEY));
    await synced;
    assert.equal(await readFile(join(folder, "LINEAR_API_KEY"), "utf8"), VAULT_KEY);
    await Effect.runPromise(keys.save({ id: "agent-5", name: undefined }, "LINEAR_API_KEY", NEW_VAULT_KEY));
    await synced;
    assert.equal(await readFile(join(folder, "LINEAR_API_KEY"), "utf8"), NEW_VAULT_KEY);
    assert.equal(await Effect.runPromise(keys.remove("agent-5", "LINEAR_API_KEY")), true);
    await synced;
    await assert.rejects(stat(join(folder, "LINEAR_API_KEY")));
    await Effect.runPromise(
      vault.save({ kind: "apiKey", id: null, name: "SENTRY_TOKEN", notes: "", key: VAULT_KEY, agents: ["agent-5"] }),
    );
    await synced;
    assert.equal(await readFile(join(folder, "SENTRY_TOKEN"), "utf8"), VAULT_KEY);
    const sentry = vault.state().items.find((item) => item.kind === "apiKey" && item.name === "SENTRY_TOKEN");
    await Effect.runPromise(
      vault.save({
        kind: "apiKey",
        id: sentry?.id ?? null,
        name: "SENTRY_TOKEN",
        notes: "",
        key: VAULT_KEY,
        agents: null,
      }),
    );
    await synced;
    await assert.rejects(stat(join(folder, "SENTRY_TOKEN")));
    await writeFile(join(root, "openbot-vault-copied.json"), "not json");
    await Effect.runPromise(vault.load());
    await Effect.runPromise(keys.syncVault());
    await assert.rejects(stat(oldPath));
    const plain = await Effect.runPromise(keys.save({ id: "agent-5", name: undefined }, "OPENAI_API_KEY", KEY));
    assert.deepEqual(plain, { name: "OPENAI_API_KEY", path: oldPath });
    await Effect.runPromise(keys.syncVault());
    assert.deepEqual(await Effect.runPromise(keys.list("agent-5")), [{ name: "OPENAI_API_KEY", path: oldPath }]);
    assert.equal(await readFile(join(folder, "notes.txt"), "utf8"), "e2e-agent-notes");
  });

  await step("logins, cards and contacts for chosen agents reach only those agents", async () => {
    const vault = await openVault("scope");
    const site = "https://example.com";
    const save = (input: Parameters<VaultService["save"]>[0]) => Effect.runPromise(vault.save(input));
    await save({
      kind: "login",
      id: null,
      website: site,
      username: "shared@example.com",
      password: "e2e-shared-password",
      notes: "",
    });
    await save({
      kind: "login",
      id: null,
      website: site,
      username: "chosen@example.com",
      password: "e2e-chosen-password",
      notes: "",
      agents: ["agent-3"],
    });
    await save({
      kind: "contact",
      id: null,
      label: "Home",
      fullName: "Ada Example",
      address: "",
      address2: "",
      city: "",
      region: "",
      postalCode: "",
      country: "",
      phone: "",
      email: "",
      agents: ["agent-3"],
    });
    await save({
      kind: "card",
      id: null,
      label: "Work",
      nameOnCard: "Ada Example",
      number: "4242424242424242",
      securityCode: "123",
      expMonth: 12,
      expYear: 2030,
      billingContactId: null,
      agents: ["agent-3"],
    });
    assert.throws(
      () =>
        decodeVaultSaveInput({
          kind: "contact",
          id: null,
          label: "x",
          fullName: "x",
          address: "",
          address2: "",
          city: "",
          region: "",
          postalCode: "",
          country: "",
          phone: "",
          email: "",
          agents: [],
        }),
      /Choose at least one agent/u,
    );
    const usernames = async (agentId?: string) =>
      ((await Effect.runPromise(vault.logins.loginsFor(site, agentId))) ?? []).map((login) => login.username);
    assert.deepEqual(await usernames(AGENT), ["shared@example.com"]);
    assert.deepEqual((await usernames("agent-3")).sort(), ["chosen@example.com", "shared@example.com"]);
    assert.deepEqual(await usernames(), ["shared@example.com"]);
    const chosen = vault.state().items.find((item) => item.kind === "login" && item.username === "chosen@example.com");
    assert.ok(chosen);
    assert.deepEqual(chosen.agents, ["agent-3"]);
    assert.equal(await Effect.runPromise(vault.logins.secretFor(chosen.id, site, "password", AGENT)), null);
    assert.equal(
      await Effect.runPromise(vault.logins.secretFor(chosen.id, site, "password", "agent-3")),
      "e2e-chosen-password",
    );
    const other = vault.items.listForAgent(AGENT);
    assert.deepEqual([other.logins.length, other.cards.length, other.contacts.length], [1, 0, 0]);
    const own = vault.items.listForAgent("agent-3");
    assert.deepEqual([own.logins.length, own.cards.length, own.contacts.length], [2, 1, 1]);
    assert.equal(vault.items.hiddenFromAgent(AGENT), 3);
    assert.equal(vault.items.hiddenFromAgent("agent-3"), 0);
    const vaultList = async (items: VaultService["items"], agentId: string) => {
      const listing = new AttentionRegistry({ ...registryHost, apiKeys, vaultItems: items });
      const result = await runCauseEffect(
        listing.listVaultItems({
          threadId: THREAD,
          turnId: "turn-vault-list",
          callId: "call-vault-list",
          ownerAgentId: agentId,
          namespace: "openbot_browser",
          tool: "list_vault_items",
          arguments: {},
        }),
      );
      const content = result.contentItems[0];
      assert.ok(content?.type === "inputText");
      return content.text;
    };
    assert.doesNotMatch(await vaultList(vault.items, AGENT), /"next"/u);
    const limited = await openVault("limited");
    await Effect.runPromise(
      limited.save({
        kind: "login",
        id: null,
        website: site,
        username: "chosen@example.com",
        password: "e2e-chosen-password",
        notes: "",
        agents: ["agent-3"],
      }),
    );
    const hiddenList = await vaultList(limited.items, AGENT);
    assert.match(
      hiddenList,
      /^\{"available":true,"logins":\[\],"cards":\[\],"contacts":\[\],"next":"The Vault is connected and has 1 item that is not shared with this agent\./u,
    );
    assert.doesNotMatch(hiddenList, /example\.com/u);
    assert.doesNotMatch(await vaultList(limited.items, "agent-3"), /"next"/u);
    assert.equal(vault.items.hasCards(AGENT), false);
    assert.equal(vault.items.hasContacts(AGENT), false);
    assert.equal(vault.items.hasCards("agent-3"), true);
    const cardId = own.cards[0]?.id ?? "";
    assert.equal(vault.items.cardSecret(cardId, AGENT), null);
    assert.equal(vault.items.cardSecret(cardId, "agent-3")?.number, "4242424242424242");
    assert.equal(await Effect.runPromise(vault.items.delete(chosen.id, AGENT)), null);
    await assert.rejects(
      Effect.runPromise(
        vault.items.save({ kind: "login", id: chosen.id, password: "e2e-x" }, { id: AGENT, name: "Coder" }),
      ),
    );
    const typed = await Effect.runPromise(
      vault.items.saveLogin(
        { origin: site, username: "chosen@example.com", password: "e2e-typed-password" },
        { id: AGENT, name: "Coder" },
      ),
    );
    assert.equal(typed.created, true);
    assert.deepEqual(vault.state().items.find((item) => item.id === typed.id)?.agents, [AGENT]);
    assert.deepEqual(await usernames("agent-4"), ["shared@example.com"]);
    assert.ok(await Effect.runPromise(vault.items.delete(typed.id, AGENT)));
    const added = await Effect.runPromise(
      vault.items.save(
        { kind: "contact", fields: { label: "Office", fullName: "Office desk" } },
        { id: "agent-3", name: "Coder" },
      ),
    );
    assert.equal(vault.state().items.find((item) => item.id === added.id)?.agents, undefined);
    await save({
      kind: "login",
      id: chosen.id,
      website: site,
      username: "chosen@example.com",
      password: null,
      notes: "n",
    });
    assert.deepEqual(vault.state().items.find((item) => item.id === chosen.id)?.agents, ["agent-3"]);
    const restarted = await openVault("scope");
    assert.deepEqual(restarted.state().items.find((item) => item.id === chosen.id)?.agents, ["agent-3"]);
    await Effect.runPromise(
      restarted.save({
        kind: "login",
        id: chosen.id,
        website: site,
        username: "chosen@example.com",
        password: null,
        notes: "n",
        agents: null,
      }),
    );
    assert.equal(restarted.state().items.find((item) => item.id === chosen.id)?.agents, undefined);
    assert.deepEqual(
      ((await Effect.runPromise(restarted.logins.loginsFor(site, AGENT))) ?? []).map((login) => login.username).sort(),
      ["chosen@example.com", "shared@example.com"],
    );
  });

  await step("a new password for another subdomain adds a login and keeps the saved one", async () => {
    const vault = await openVault("subdomains");
    const coder = { id: AGENT, name: "Coder" };
    const userLogin = async (website: string, username: string, password: string) => {
      const state = await Effect.runPromise(
        vault.save({ kind: "login", id: null, website, username, password, notes: "" }),
      );
      const saved = state.items.find((item) => item.kind === "login" && item.website === website);
      assert.ok(saved);
      return saved;
    };
    const typeLogin = (origin: string, username: string, password: string) =>
      Effect.runPromise(vault.items.saveLogin({ origin, username, password }, coder));
    const password = (id: string, origin: string) =>
      Effect.runPromise(vault.logins.secretFor(id, origin, "password", AGENT));
    const status = await userLogin("status.example.com", "blake", "e2e-status-password");

    const billing = await typeLogin("https://billing.example.com", "blake", "e2e-billing-password");
    assert.deepEqual([billing.created, billing.changed, billing.name], [true, true, "billing.example.com"]);
    assert.notEqual(billing.id, status.id);
    assert.equal(await password(status.id, "https://status.example.com"), "e2e-status-password");
    assert.equal(await password(billing.id, "https://billing.example.com"), "e2e-billing-password");

    const shop = await typeLogin("https://shop.example.com", "blake", "e2e-status-password");
    assert.deepEqual([shop.id, shop.created, shop.changed], [status.id, false, false]);

    const changed = await typeLogin("https://status.example.com", "blake", "e2e-status-new-password");
    assert.deepEqual([changed.id, changed.created, changed.changed], [status.id, false, true]);
    assert.equal(await password(status.id, "https://status.example.com"), "e2e-status-new-password");
    assert.equal(await password(billing.id, "https://billing.example.com"), "e2e-billing-password");

    const kept = await Effect.runPromise(
      vault.save({
        kind: "login",
        id: null,
        website: "admin.example.com",
        username: "blake",
        password: "e2e-admin-password",
        notes: "",
        agents: ["agent-3"],
      }),
    );
    const keptId = kept.items.find((item) => item.kind === "login" && item.website === "admin.example.com")?.id;
    const admin = await typeLogin("https://admin.example.com", "blake", "e2e-admin-agent-password");
    assert.deepEqual([admin.created, admin.changed], [true, true]);
    assert.notEqual(admin.id, keptId);
    assert.deepEqual(vault.state().items.find((item) => item.id === admin.id)?.agents, [AGENT]);
    assert.equal(await password(status.id, "https://status.example.com"), "e2e-status-new-password");
    assert.ok(await Effect.runPromise(vault.items.delete(admin.id, AGENT)));
    assert.ok(keptId && (await Effect.runPromise(vault.delete(keptId))));

    const apex = await userLogin("example.com", "ada", "e2e-apex-password");
    const www = await typeLogin("https://www.example.com", "ada", "e2e-www-password");
    assert.deepEqual([www.id, www.created, www.changed], [apex.id, false, true]);
    assert.equal(vault.state().items.filter((item) => item.kind === "login").length, 3);
  });

  await step(
    "with a Vault, the form saves the key there for every agent and deletes the asking agent's own copy",
    async () => {
      const { vault, keys, registry: formRegistry } = await vaultRegistry("form");
      const formClient = new RecordingClient("/nonexistent/codex");
      const ask = (name: string, turnId: string) =>
        surfaceKeyForm(formRegistry, formClient, name, `${name} for the deploy`, turnId);
      const respond = (requestId: number, answers: Record<string, string[]>, responder?: PromptResponder) =>
        runCauseEffect(formRegistry.respondToPrompt({ requestId, answers }, responder));

      const scope = ask("DEPLOY_TOKEN", "turn-vault-0").spec;
      assert.ok(scope.type === "form");
      const scopeField = scope.fields?.find((field) => field.id === UI_API_KEY_SCOPE_FIELD_ID);
      assert.ok(scopeField && scopeField.kind === "segmented");
      assert.deepEqual(scopeField.options, ["All agents (Vault)", API_KEY_SCOPE_AGENT]);
      assert.equal(scopeField.value, "All agents (Vault)");
      formRegistry.cancelRequest(formClient, nextRequest - 1);

      await Effect.runPromise(keys.save({ id: AGENT, name: "Coder" }, "DEPLOY_TOKEN", KEY));
      assert.deepEqual(vault.items.apiKeys(AGENT), [{ name: "DEPLOY_TOKEN", value: KEY, own: true }]);
      const { id, spec } = ask("DEPLOY_TOKEN", "turn-vault-1");
      const values = { [API_KEY_FIELD_ID]: ` ${VAULT_KEY}\n`, [UI_API_KEY_SCOPE_FIELD_ID]: "All agents (Vault)" };
      const answers = uiBlockAnswersFromResponse(spec, { actionId: "submit", values });
      await respond(id, answers, MEMBER);
      const vaultPath = join(root, "form-api-keys", ".vault", AGENT, "DEPLOY_TOKEN");
      const result = agentAnswer(formClient.answers.get(id));
      assert.deepEqual(result, {
        status: "saved",
        blockId: `block-${id}`,
        name: "DEPLOY_TOKEN",
        path: vaultPath,
        source: "vault",
      });
      assert.deepEqual(vault.items.apiKeys(AGENT), [{ name: "DEPLOY_TOKEN", value: VAULT_KEY, own: false }]);
      assert.equal(vault.state().items.filter((item) => item.kind === "apiKey").length, 1);
      assert.equal(await readFile(vaultPath, "utf8"), VAULT_KEY);
      const otherAgent = await Effect.runPromise(keys.list("agent-4"));
      const otherPath = join(root, "form-api-keys", ".vault", "agent-4", "DEPLOY_TOKEN");
      assert.deepEqual(otherAgent, [{ name: "DEPLOY_TOKEN", path: otherPath, source: "vault" }]);
      const added = vault.state().items.find((item) => item.kind === "apiKey" && item.name === "DEPLOY_TOKEN");
      assert.equal(added?.addedBy, "Coder");
      const message = snapshot.messages.find((candidate) => candidate.uiBlock?.blockId === `block-${id}`);
      assert.equal(message?.uiBlock?.state.status, "answered");
      assert.equal(message?.uiBlock?.state.outcome, "Saved to Vault: DEPLOY_TOKEN");
      assert.equal(message?.uiBlock?.apiKey, true);
      for (const raw of formClient.answers.values()) assert.ok(!raw.includes(VAULT_KEY), "the key is in a result");
      assert.ok(!JSON.stringify(events).includes(VAULT_KEY), "the key is in an event");
      assert.ok(!JSON.stringify(snapshot).includes(VAULT_KEY), "the key is in the stored conversation");

      return { result };
    },
  );

  await step("with a Vault, Only this agent saves the key in the Vault for this agent only", async () => {
    const { vault, keys, registry: privateRegistry } = await vaultRegistry("private");
    const { id, spec } = surfaceKeyForm(privateRegistry, client, "PRIVATE_TOKEN", "Private token", "turn-private");
    const values = { [API_KEY_FIELD_ID]: KEY, [UI_API_KEY_SCOPE_FIELD_ID]: API_KEY_SCOPE_AGENT };
    await runCauseEffect(
      privateRegistry.respondToPrompt({
        requestId: id,
        answers: uiBlockAnswersFromResponse(spec, { actionId: "submit", values }),
      }),
    );
    const path = join(root, "private-api-keys", ".vault", AGENT, "PRIVATE_TOKEN");
    assert.deepEqual(agentAnswer(client.answers.get(id)), {
      status: "saved",
      blockId: `block-${id}`,
      name: "PRIVATE_TOKEN",
      path,
    });
    assert.equal(await readFile(path, "utf8"), KEY);
    await assert.rejects(stat(join(root, "private-api-keys", AGENT)));
    assert.deepEqual(vault.items.apiKeys(AGENT), [{ name: "PRIVATE_TOKEN", value: KEY, own: true }]);
    const saved = vault.state().items.find((item) => item.kind === "apiKey" && item.name === "PRIVATE_TOKEN");
    assert.deepEqual(saved?.agents, [AGENT]);
    assert.equal(saved?.addedBy, "Coder");
    assert.deepEqual(vault.items.apiKeys("agent-4"), []);
    assert.deepEqual(await Effect.runPromise(keys.list("agent-4")), []);
    await assert.rejects(stat(join(root, "private-api-keys", ".vault", "agent-4", "PRIVATE_TOKEN")));
  });

  await step(
    "list_api_keys shows the Vault keys when the older key folder or its index cannot be read (#34468)",
    async () => {
      const { vault, keys } = await vaultRegistry("unreadable");
      await Effect.runPromise(vault.items.saveApiKey({ name: "VAULT_TOKEN", key: VAULT_KEY }, AGENT_IN_VAULT, true));
      const vaultFolder = join(root, "unreadable-api-keys", ".vault", AGENT);
      const oldFolder = join(root, "unreadable-api-keys", AGENT);
      const index = join(oldFolder, ".openbot-keys");
      const listed = async () => {
        const listedKeys = await Effect.runPromise(keys.list(AGENT, "skip"));
        for (const key of listedKeys) assert.equal(key.path, join(vaultFolder, key.name));
        return listedKeys.map((key) => key.name);
      };
      const strictFails = () => assert.rejects(Effect.runPromise(keys.list(AGENT)));
      assert.deepEqual(await listed(), ["VAULT_TOKEN"]);

      const accessModesWork = process.platform !== "win32" && process.getuid?.() !== 0;
      if (accessModesWork) {
        await mkdir(oldFolder, { recursive: true });
        await writeFile(join(oldFolder, "OLD_TOKEN"), KEY, { mode: 0o600 });
        await chmod(oldFolder, 0o300);
        assert.deepEqual(await listed(), ["VAULT_TOKEN"], "folder with no read access");
        await strictFails();
        for (const blocked of [vaultFolder, join(vaultFolder, ".."), join(oldFolder, "..")]) {
          await chmod(blocked, 0o000);
          await assert.rejects(listed(), "a Vault key that cannot be listed: the list does not hide it");
          await chmod(blocked, 0o700);
        }
        assert.deepEqual(await listed(), ["VAULT_TOKEN"], "access to the Vault copies restored");
        await chmod(oldFolder, 0o700);
        assert.deepEqual(await listed(), ["OLD_TOKEN", "VAULT_TOKEN"], "folder access restored");
        const moved = vault.items.apiKeys(AGENT).find((key) => key.name === "OLD_TOKEN");
        assert.equal(moved?.value, KEY, "the older key moved into the Vault with its value");

        await writeFile(index, "");
        await chmod(index, 0o000);
        assert.deepEqual(await listed(), ["OLD_TOKEN", "VAULT_TOKEN"], "index with no read access");
        await strictFails();
        await chmod(index, 0o600);
        await rm(oldFolder, { recursive: true, force: true });
      }

      await writeFile(oldFolder, "");
      const shownKeys = accessModesWork ? ["OLD_TOKEN", "VAULT_TOKEN"] : ["VAULT_TOKEN"];
      assert.deepEqual(await listed(), shownKeys, "file in place of the folder");
      await strictFails();
      const noVault = new AgentApiKeys(join(root, "unreadable-api-keys"));
      await assert.rejects(Effect.runPromise(noVault.list(AGENT, "skip")), "no Vault: the list does not look empty");
      await rm(oldFolder, { force: true });
      return { accessModesWork, keys: await listed() };
    },
  );

  await step("an agent learns what to do when its commands cannot see the key folder (#45938)", async () => {
    const pathTools = ["list_api_keys", "request_api_key", "save_api_key"];
    for (const provider of ["acp", "hermes", "claude", "codex"] as const)
      for (const tool of pathTools) {
        const found = discoverTools(
          {
            threadId: THREAD,
            turnId: "turn-1",
            callId: "call-1",
            namespace: "openbot",
            tool: "tool_describe",
            arguments: { name: `openbot.${tool}` },
          },
          provider,
        );
        assert.ok(JSON.stringify(found.guidance).includes(MISSING_KEY_FOLDER_RULE), `${provider} ${tool}`);
      }
    const folderSearch = discoverTools(
      {
        threadId: THREAD,
        turnId: "turn-1",
        callId: "call-1",
        namespace: "openbot",
        tool: "tool_search",
        arguments: { query: "read file in folder" },
      },
      "claude",
    );
    assert.ok(
      !folderSearch.tools.some(({ name }) => name === "openbot.list_api_keys"),
      "a folder search finds the keys",
    );
    for (const provider of ["acp", "hermes"] as const) {
      const listed = withCatalogTools([{ ...OPENBOT_DYNAMIC_TOOLS, tools: [] }], provider).flatMap(
        ({ tools }) => tools,
      );
      const direct = listed.find((tool) => tool.name === "list_api_keys");
      assert.ok(direct?.description?.includes(MISSING_KEY_FOLDER_RULE), `${provider} gets the tools with no guidance`);
    }
  });

  await step("a pasted SSH private key reaches the agent as a file that ssh accepts", async () => {
    const keyFolder = await mkdtemp(join(root, "ssh-key-"));
    const keyFile = join(keyFolder, "id_ed25519");
    await runTool("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "e2e", "-f", keyFile]);
    const pasted = await readFile(keyFile, "utf8");
    const publicKey = (await readFile(`${keyFile}.pub`, "utf8")).split(" ").slice(0, 2).join(" ");
    assert.ok(pasted.endsWith("\n") && pasted.trim().split("\n").length > 3, "the test key is not multi-line");
    const { vault, keys, registry: sshRegistry } = await vaultRegistry("ssh");
    const checkFile = async (path: string) => {
      assert.ok((await readFile(path)).equals(Buffer.from(pasted, "utf8")), "the key file differs from the key");
      assert.equal((await stat(path)).mode & 0o777, 0o600);
      const derived = (await runTool("ssh-keygen", ["-y", "-f", path])).stdout.trim().split(" ").slice(0, 2).join(" ");
      assert.equal(derived, publicKey);
    };
    await Effect.runPromise(
      vault.save(
        decodeVaultSaveInput({
          kind: "apiKey",
          id: null,
          name: "DEPLOY_SSH_KEY",
          notes: "",
          key: pasted,
          agents: null,
        }),
      ),
    );
    const listed = await Effect.runPromise(keys.list(AGENT));
    const panelPath = join(root, "ssh-api-keys", ".vault", AGENT, "DEPLOY_SSH_KEY");
    assert.equal(listed.find((key) => key.name === "DEPLOY_SSH_KEY")?.path, panelPath);
    await checkFile(panelPath);
    assert.equal((await stat(join(root, "ssh-api-keys", ".vault", AGENT))).mode & 0o777, 0o700);
    await Effect.runPromise(keys.list(AGENT));
    await checkFile(panelPath);

    const { id, spec } = surfaceKeyForm(sshRegistry, client, "CHAT_SSH_KEY", "Deploy key", "turn-ssh");
    await runCauseEffect(
      sshRegistry.respondToPrompt(
        {
          requestId: id,
          answers: uiBlockAnswersFromResponse(spec, {
            actionId: "submit",
            values: { [API_KEY_FIELD_ID]: pasted, [UI_API_KEY_SCOPE_FIELD_ID]: "All agents (Vault)" },
          }),
        },
        ADMIN,
      ),
    );
    const chatPath = join(root, "ssh-api-keys", ".vault", AGENT, "CHAT_SSH_KEY");
    assert.equal(agentAnswer(client.answers.get(id)).path, chatPath);
    await checkFile(chatPath);

    const lines = pasted.trim().split("\n");
    const bodyLines = lines.slice(1, -1);
    for (const rules of [redactText, redactPostText]) {
      for (const text of rules(`The file holds:\n${pasted}done`).split("\n"))
        for (const line of bodyLines) assert.ok(!text.includes(line), "a line of the key is in a masked reply");
      for (const line of bodyLines) assert.equal(rules(`line\n${line}\nok`), "line\n[redacted]\nok");
    }
    for (const raw of client.answers.values())
      for (const line of bodyLines) assert.ok(!raw.includes(line), "a line of the key is in a result");
    return {
      bytes: Buffer.byteLength(pasted),
      lines: lines.length,
      finalNewline: true,
      mode: "0600",
      sshKeygen: "accepted",
    };
  });

  await step("a key pasted with CRLF, spaces, blank lines or a passphrase gives a file that ssh accepts", async () => {
    const keyFolder = await mkdtemp(join(root, "ssh-variants-"));
    const makeKey = async (name: string, args: readonly string[]) => {
      const file = join(keyFolder, name);
      await runTool("ssh-keygen", ["-q", "-C", "e2e", "-f", file, ...args]);
      return readFile(file, "utf8");
    };
    const ed25519 = await makeKey("ed25519", ["-t", "ed25519", "-N", ""]);
    const variants = [
      { name: "CRLF_KEY", canonical: ed25519, pasted: ed25519.replaceAll("\n", "\r\n"), passphrase: "" },
      { name: "SPACED_KEY", canonical: ed25519, pasted: ed25519.replaceAll("\n", "  \n"), passphrase: "" },
      { name: "BLANK_LINES_KEY", canonical: ed25519, pasted: `\n\n${ed25519}\n\n`, passphrase: "" },
      {
        name: "PASSPHRASE_KEY",
        canonical: await makeKey("passphrase", ["-t", "ed25519", "-N", "e2e-pass"]),
        passphrase: "e2e-pass",
      },
      { name: "RSA_4096_KEY", canonical: await makeKey("rsa", ["-t", "rsa", "-b", "4096", "-N", ""]), passphrase: "" },
      {
        name: "PEM_ENCRYPTED_KEY",
        canonical: await makeKey("pem", ["-t", "rsa", "-b", "2048", "-m", "PEM", "-N", "e2e-pass"]),
        passphrase: "e2e-pass",
      },
    ];
    const { vault, keys } = await vaultRegistry("ssh-variants");
    const results: Record<string, { bytes: number; lines: number }> = {};
    for (const variant of variants) {
      await Effect.runPromise(
        vault.save(
          decodeVaultSaveInput({
            kind: "apiKey",
            id: null,
            name: variant.name,
            notes: "",
            key: variant.pasted ?? variant.canonical,
            agents: null,
          }),
        ),
      );
      const path = (await Effect.runPromise(keys.list(AGENT))).find((key) => key.name === variant.name)?.path;
      assert.ok(path, `${variant.name} has no file`);
      assert.ok((await readFile(path)).equals(Buffer.from(variant.canonical, "utf8")), `${variant.name} file differs`);
      await runTool("ssh-keygen", ["-y", "-P", variant.passphrase, "-f", path]);
      const keyLines = variant.canonical.split("\n");
      const headless = variant.canonical.replace(/^-----BEGIN[^\n]*\n/u, "");
      const hidden = keyLines.filter(
        (line) => line !== "" && !line.startsWith("-----") && line !== "Proc-Type: 4,ENCRYPTED",
      );
      for (const rules of [redactPostText, redactText]) {
        const shown = rules(headless).split("\n");
        for (const line of hidden) assert.ok(!shown.includes(line), `${variant.name} shows a key line`);
      }
      results[variant.name] = { bytes: Buffer.byteLength(variant.canonical), lines: keyLines.length - 1 };
    }
    return results;
  });

  await step("a typed key that the form cannot read keeps the form open, and saves nothing", async () => {
    const { keys, registry: unreadRegistry } = await vaultRegistry("unread");
    const { id } = surfaceKeyForm(unreadRegistry, client, "UNREAD_TOKEN", "Unread token", "turn-unread");
    const respond = (answers: Record<string, string[]>, responder?: PromptResponder) =>
      runCauseEffect(unreadRegistry.respondToPrompt({ requestId: id, answers }, responder));
    const unreadable = /OpenBot could not read the API key/;
    await assert.rejects(
      respond({ [API_KEY_FIELD_ID]: [KEY], [UI_API_KEY_SCOPE_FIELD_ID]: ["Todos os agentes"] }, MEMBER),
      unreadable,
    );
    await assert.rejects(
      respond({ [API_KEY_FIELD_ID]: [KEY], [UI_API_KEY_SCOPE_FIELD_ID]: ["Todos os agentes"] }),
      unreadable,
    );
    await assert.rejects(
      respond({ [API_KEY_FIELD_ID]: ["k".repeat(8_001)], [UI_API_KEY_SCOPE_FIELD_ID]: ["All agents (Vault)"] }),
      unreadable,
    );
    assert.equal(client.answers.has(id), false, "the agent got an answer for a refused form");
    assert.deepEqual(await Effect.runPromise(keys.list(AGENT)), []);
    const message = snapshot.messages.find((candidate) => candidate.uiBlock?.blockId === `block-${id}`);
    assert.equal(message?.uiBlock?.state.status, "pending");
    await respond({ [API_KEY_FIELD_ID]: [KEY], [UI_API_KEY_SCOPE_FIELD_ID]: ["All agents (Vault)"] });
    assert.equal(agentAnswer(client.answers.get(id)).status, "saved");
    assert.deepEqual(
      (await Effect.runPromise(keys.list(AGENT))).map((key) => key.name),
      ["UNREAD_TOKEN"],
    );
  });

  await step("with a provider time limit, the form stays open and a late key goes to the agent", async () => {
    const vault = await openVault("late");
    const keys = new AgentApiKeys(join(root, "late-api-keys"), vault.items);
    const lateAnswers: Array<{ target: unknown; text: string }> = [];
    const lateRegistry = new AttentionRegistry({
      ...registryHost,
      apiKeys: keys,
      vaultItems: vault.items,
      agentName: () => "Coder",
      lateAnswerTarget: () => ({}),
      sendLateAnswer: (_agentId, target, text) => lateAnswers.push({ target, text }),
    });
    const lateClient = new AnsweredClient("/nonexistent/codex");
    const ask = (name: string, turnId: string, answerBeforeMs: number) =>
      surfaceKeyForm(lateRegistry, lateClient, name, `${name} for the deploy`, turnId, answerBeforeMs);
    const submit = (id: number, spec: UiBlockSpec, value: string) =>
      runCauseEffect(
        lateRegistry.respondToPrompt(
          {
            requestId: id,
            answers: uiBlockAnswersFromResponse(spec, {
              actionId: "submit",
              values: { [API_KEY_FIELD_ID]: value, [UI_API_KEY_SCOPE_FIELD_ID]: "All agents (Vault)" },
            }),
          },
          MEMBER,
        ),
      );

    const late = ask("LATE_TOKEN", "turn-late", 1);
    const waiting = agentAnswer(await lateClient.answered(late.id));
    assert.equal(waiting.status, "waiting");
    assert.equal(waiting.blockId, `block-${late.id}`);
    assert.match(waiting.next ?? "", /Do not call request_api_key again/);
    assert.match(waiting.next ?? "", /a new form in this chat closes this one/);
    lateRegistry.cancelRequest(lateClient, late.id, true);
    lateRegistry.clearForTurn(THREAD, "turn-late", true);
    const open = snapshot.messages.find((candidate) => candidate.uiBlock?.blockId === `block-${late.id}`);
    assert.equal(open?.uiBlock?.state.status, "pending");
    await submit(late.id, late.spec, VAULT_KEY);
    const latePath = join(root, "late-api-keys", ".vault", AGENT, "LATE_TOKEN");
    assert.equal(await readFile(latePath, "utf8"), VAULT_KEY);
    assert.deepEqual(lateAnswers, [
      { target: {}, text: `> LATE_TOKEN for the deploy\n\n\`LATE_TOKEN\`\n\n\`${latePath}\`` },
    ]);
    const saved = snapshot.messages.find((candidate) => candidate.uiBlock?.blockId === `block-${late.id}`);
    assert.equal(saved?.uiBlock?.state.status, "answered");
    assert.equal(saved?.uiBlock?.state.outcome, "Saved to Vault: LATE_TOKEN");

    const stopped = ask("STOPPED_TOKEN", "turn-stopped", 60_000);
    lateRegistry.cancelRequest(lateClient, stopped.id, true);
    assert.equal(agentAnswer(lateClient.answers.get(stopped.id)).status, "waiting");
    await submit(stopped.id, stopped.spec, NEW_VAULT_KEY);
    const stoppedPath = join(root, "late-api-keys", ".vault", AGENT, "STOPPED_TOKEN");
    assert.equal(await readFile(stoppedPath, "utf8"), NEW_VAULT_KEY);
    assert.equal(lateAnswers.length, 2);
    assert.ok(lateAnswers[1]?.text.endsWith(`\`${stoppedPath}\``));

    const { id: plainId } = surfaceKeyForm(lateRegistry, lateClient, "PLAIN_TOKEN", "Plain token", "turn-plain");
    lateRegistry.cancelRequest(lateClient, plainId);
    assert.equal(agentAnswer(lateClient.answers.get(plainId)).status, "expired");

    for (const entry of lateAnswers)
      for (const value of [VAULT_KEY, NEW_VAULT_KEY])
        assert.ok(!entry.text.includes(value), "the key is in a late answer");
    for (const raw of lateClient.answers.values())
      for (const value of [VAULT_KEY, NEW_VAULT_KEY]) assert.ok(!raw.includes(value), "the key is in a result");
    return { lateAnswers: lateAnswers.length };
  });

  await step("a new message keeps a login form open, and a later save goes to the agent (#33999)", async () => {
    const vault = await openVault("message");
    const lateAnswers: string[] = [];
    const messageRegistry = new AttentionRegistry({
      ...registryHost,
      apiKeys: new AgentApiKeys(join(root, "message-api-keys"), vault.items),
      vaultItems: vault.items,
      agentName: () => "Coder",
      lateAnswerTarget: () => ({}),
      sendLateAnswer: (_agentId, _target, text) => lateAnswers.push(text),
    });
    const messageClient = new AnsweredClient("/nonexistent/codex");
    const askLogin = async (turnId: string, answerBeforeMs?: number) => {
      const id = nextRequest++;
      const params = {
        threadId: THREAD,
        turnId,
        callId: `call-${id}`,
        namespace: "openbot_browser",
        tool: "request_vault_item",
        arguments: { kind: "login", title: "Example sign-in", website: "https://example.com" },
      };
      const refused = await runCauseEffect(
        messageRegistry.requestVaultItem(
          messageClient,
          { id, method: "item/tool/call", params, ...(answerBeforeMs === undefined ? {} : { answerBeforeMs }) },
          { ...params, ownerAgentId: AGENT },
        ),
      );
      assert.equal(refused, null);
      const card = snapshot.messages.at(-1)?.uiBlock;
      assert.ok(card, "the form is not in the chat");
      return { id, card };
    };
    const cardState = (blockId: string) =>
      snapshot.messages.find((candidate) => candidate.uiBlock?.blockId === blockId)?.uiBlock?.state;

    const needsYou = () =>
      buildAttentionQueue({
        agents: [{ id: AGENT, threadId: THREAD }],
        tasks: () => [],
        pending: messageRegistry.pendingAttention(),
        askedAt: (requestId) => messageRegistry.requestAskedAt(requestId),
        needsChat: (requestId) => messageRegistry.requestNeedsChat(requestId),
        unread: () => false,
        latestReply: () => null,
        turnAttachments: () => [],
      });

    const login = await askLogin("turn-login");
    assert.equal(messageRegistry.hasAttentionFor(AGENT), true);
    messageRegistry.releaseForUserMessage(AGENT, THREAD, "turn-login");
    assert.equal(messageRegistry.hasAttentionFor(AGENT), false, "an open vault form after a message blocks the agent");
    const waiting = agentAnswer(await messageClient.answered(login.id));
    assert.equal(waiting.status, "waiting");
    assert.match(waiting.next ?? "", /also after a new message/);
    assert.equal(cardState(login.card.blockId)?.status, "pending");
    messageRegistry.closeDetachedForUserMessage(AGENT, THREAD);
    assert.equal(cardState(login.card.blockId)?.status, "pending");

    const [waitingItem] = needsYou();
    const asked = events.findLast((event) => event.type === "prompt");
    assert.ok(waitingItem && asked, "the open form is not in the Needs you list");
    const wait = requestWaitOf(
      reduceThreadWaits([], asked, () => false),
      waitingItem.id,
    );
    assert.ok(wait, "the phone does not find the wait of the Needs you row");
    const cardMessage = snapshot.messages.find(
      (candidate) => candidate.id === questionPromptMessageId(wait.turnId, wait.requestId),
    );
    assert.equal(cardMessage?.uiBlock?.blockId, login.card.blockId, "the Needs you row opens a different message");

    await runCauseEffect(
      messageRegistry.respondToPrompt(
        {
          requestId: login.id,
          answers: uiBlockAnswersFromResponse(login.card.spec, {
            actionId: "submit",
            values: { website: "https://example.com", username: "ada@example.com", password: "e2e-late-password" },
          }),
        },
        MEMBER,
      ),
    );
    assert.equal(vault.state().items.length, 1);
    assert.equal(cardState(login.card.blockId)?.status, "answered");
    assert.deepEqual(needsYou(), []);
    assert.equal(lateAnswers.length, 1);
    assert.match(lateAnswers[0] ?? "", /^> Example sign-in/);
    assert.ok(!lateAnswers[0]?.includes("e2e-late-password"), "the password is in the late answer");

    const timed = await askLogin("turn-timed", 1);
    assert.equal(agentAnswer(await messageClient.answered(timed.id)).status, "waiting");
    assert.equal(messageRegistry.hasAttentionFor(AGENT), true, "a form the user still fills does not count");
    messageRegistry.closeDetachedForUserMessage(AGENT, THREAD);
    assert.equal(cardState(timed.card.blockId)?.status, "pending");
    assert.equal(messageRegistry.hasAttentionFor(AGENT), false, "a form kept open by a message still blocks the agent");

    const spoken = await askLogin("turn-spoken");
    messageRegistry.releaseForUserMessage(AGENT, THREAD, "turn-spoken", true, true);
    assert.match(agentAnswer(await messageClient.answered(spoken.id)).next ?? "", /also after a new message/);
    assert.equal(cardState(spoken.card.blockId)?.status, "pending");

    const first = await askLogin("turn-first");
    messageRegistry.releaseForUserMessage(AGENT, THREAD, "turn-first");
    const second = await askLogin("turn-second");
    assert.equal(cardState(first.card.blockId)?.status, "expired");
    messageRegistry.cancelRequest(messageClient, second.id);
    assert.equal(cardState(second.card.blockId)?.status, "expired");
    return { lateAnswers: lateAnswers.length };
  });

  await step(
    "when one copy of a Vault key cannot be written, the agent still gets each key it can use (#23544)",
    async () => {
      const { vault, keys } = await vaultRegistry("blocked");
      const vaultFolder = join(root, "blocked-api-keys", ".vault");
      const saveKey = (name: string, key: string, agents?: string[]) =>
        Effect.runPromise(
          vault.save({ kind: "apiKey", id: null, name, notes: "", key, ...(agents ? { agents } : {}) }),
        );
      await saveKey("ALPHA_TOKEN", "e2e-alpha-line-91d2\r\ne2e-alpha-line-7b1c");
      await saveKey("ZULU_TOKEN", "e2e-zulu-shared-4c7e");
      await saveKey("ALPHA_TOKEN", "e2e-alpha-chosen-0b3f", ["agent-5", "agent-6"]);
      await mkdir(join(vaultFolder, AGENT, "ALPHA_TOKEN"), { recursive: true });
      await mkdir(join(vaultFolder, "agent-5", "ALPHA_TOKEN"), { recursive: true });
      const listed = await Effect.runPromise(keys.list(AGENT));
      assert.deepEqual(listed, [
        { name: "ALPHA_TOKEN", path: join(vaultFolder, "ALPHA_TOKEN"), source: "vault" },
        { name: "ZULU_TOKEN", path: join(vaultFolder, AGENT, "ZULU_TOKEN"), source: "vault" },
      ]);
      assert.equal(
        await readFile(join(vaultFolder, "ALPHA_TOKEN"), "utf8"),
        "e2e-alpha-line-91d2\ne2e-alpha-line-7b1c\n",
      );
      assert.equal(await readFile(join(vaultFolder, AGENT, "ZULU_TOKEN"), "utf8"), "e2e-zulu-shared-4c7e");
      const chosen = await Effect.runPromise(keys.list("agent-5"));
      assert.deepEqual(chosen, [
        { name: "ZULU_TOKEN", path: join(vaultFolder, "agent-5", "ZULU_TOKEN"), source: "vault" },
      ]);
      return { listed: listed.map((key) => key.name), chosen: chosen.map((key) => key.name) };
    },
  );

  await step("a new value wins over an old key file, in the form and in the Vault page (#38487)", async () => {
    const { vault, keys, registry: replaceRegistry } = await vaultRegistry("replace");
    let synced: Promise<void> = Promise.resolve();
    vault.onChanged(() => {
      synced = Effect.runPromise(keys.syncVault());
    });
    vault.guardPersonChanges((change) => keys.guardVaultChange(change));
    const keyRoot = join(root, "replace-api-keys");
    const name = "REPLACED_TOKEN";
    const oldPath = join(keyRoot, AGENT, name);
    const vaultPath = join(keyRoot, ".vault", AGENT, name);
    const putOldFile = async (value: string, file = oldPath) => {
      await mkdir(join(file, ".."), { recursive: true, mode: 0o700 });
      await rm(file, { force: true });
      await writeFile(file, value, { mode: 0o600 });
    };
    const answerForm = async (value: string, scope: string) => {
      const turnId = `turn-replace-${nextRequest}`;
      const { id, spec } = surfaceKeyForm(replaceRegistry, client, name, "Replaced token", turnId);
      const values = { [API_KEY_FIELD_ID]: value, [UI_API_KEY_SCOPE_FIELD_ID]: scope };
      await runCauseEffect(
        replaceRegistry.respondToPrompt({
          requestId: id,
          answers: uiBlockAnswersFromResponse(spec, { actionId: "submit", values }),
        }),
      );
      await synced;
      return agentAnswer(client.answers.get(id));
    };
    const saved = () => vault.state().items.filter((item) => item.kind === "apiKey" && item.name === name);

    await answerForm("e2e-replace-first", API_KEY_SCOPE_AGENT);
    for (const scope of [API_KEY_SCOPE_AGENT, "All agents (Vault)", API_KEY_SCOPE_AGENT]) {
      await putOldFile("e2e-replace-first");
      const value = `e2e-replace-form-${nextRequest}`;
      const result = await answerForm(value, scope);
      assert.equal(result.status, "saved");
      assert.equal(result.path, vaultPath);
      assert.equal(await readFile(vaultPath, "utf8"), value, scope);
      assert.equal(vault.items.apiKeys(AGENT).find((key) => key.name === name)?.value, value);
    }

    const pageSave = async (id: string | null, key: string | null, agents: string[] | null) => {
      await Effect.runPromise(vault.save({ kind: "apiKey", id, name, notes: "", key, agents }));
      await synced;
    };
    const own = () => saved().find((item) => item.agents?.length === 1 && item.agents[0] === AGENT);
    await putOldFile("e2e-replace-first");
    await pageSave(own()?.id ?? null, "e2e-replace-page", [AGENT]);
    assert.equal(await readFile(vaultPath, "utf8"), "e2e-replace-page");
    assert.equal(await readFile(oldPath, "utf8"), "e2e-replace-page");

    await putOldFile("e2e-replace-first");
    await pageSave(own()?.id ?? null, "e2e-replace-page", [AGENT]);
    assert.equal(await readFile(vaultPath, "utf8"), "e2e-replace-page", "the same value again");

    const otherOldPath = join(keyRoot, "agent-4", name);
    await putOldFile("e2e-replace-other", otherOldPath);
    await pageSave(own()?.id ?? null, "e2e-replace-page-2", [AGENT]);
    assert.equal(await readFile(vaultPath, "utf8"), "e2e-replace-page-2");
    assert.equal(vault.items.apiKeys("agent-4").find((key) => key.name === name)?.value, "e2e-replace-other");

    const ownId = own()?.id;
    assert.ok(ownId);
    await assert.rejects(pageSave("missing-item", "e2e-replace-refused", [AGENT]));
    assert.equal(await readFile(vaultPath, "utf8"), "e2e-replace-page-2");

    await putOldFile("e2e-replace-first");
    await Effect.runPromise(vault.delete(ownId));
    await synced;
    assert.equal(own(), undefined);
    await assert.rejects(lstat(oldPath));
    return { saves: 8 };
  });

  await step(
    "a key saved while the Vault was closed is newer than the Vault key, and a failed save keeps it",
    async () => {
      let open = true;
      const store = () => new VaultStore(join(root, "openbot-vault-closed.json"), REVERSING_CIPHER);
      const start = async () => {
        const vault = new VaultService({ store: store(), canPersist: () => open });
        await Effect.runPromise(vault.load());
        const keys = new AgentApiKeys(join(root, "closed-api-keys"), vault.items);
        await Effect.runPromise(keys.syncVault());
        return { vault, keys };
      };
      const agent = { id: AGENT, name: "Coder" };
      const value = async (keys: AgentApiKeys) => {
        const path = (await Effect.runPromise(keys.list(AGENT))).find((key) => key.name === "CLOSED_TOKEN")?.path;
        assert.ok(path);
        return readFile(path, "utf8");
      };
      await Effect.runPromise((await start()).keys.save(agent, "CLOSED_TOKEN", "e2e-closed-first"));
      open = false;
      const closed = await start();
      await Effect.runPromise(closed.keys.save(agent, "CLOSED_TOKEN", "e2e-closed-second"));
      assert.equal(await value(closed.keys), "e2e-closed-second");
      open = true;
      const reopened = await start();
      assert.equal(await value(reopened.keys), "e2e-closed-second");

      const plain = join(root, "closed-api-keys", AGENT, "CLOSED_TOKEN");
      await rm(plain, { force: true });
      await writeFile(plain, "e2e-closed-third", { mode: 0o600 });
      const refusing = new AgentApiKeys(join(root, "closed-api-keys"), {
        ...reopened.vault.items,
        saveApiKey: () => Effect.fail(new PasswordVaultError({ cause: new Error("The disk is full.") })),
      });
      await assert.rejects(Effect.runPromise(refusing.save(agent, "CLOSED_TOKEN", "e2e-closed-lost")));
      assert.equal(await readFile(plain, "utf8"), "e2e-closed-third");
      assert.equal(await value(reopened.keys), "e2e-closed-third");
    },
  );

  await writeFile(join(OUT, "report.json"), `${JSON.stringify({ passed: true, steps }, null, 2)}\n`);
  process.stdout.write(`agent-api-keys-e2e: ${steps.length} steps passed\n`);
} catch (error) {
  await writeFile(join(OUT, "report.json"), `${JSON.stringify({ passed: false, steps }, null, 2)}\n`);
  throw error;
} finally {
  await rm(root, { recursive: true, force: true });
}
