import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { agentProviderDescriptor, isAgentProvider } from "@openbot/contracts/agent-providers";
import type {
  AgentSummary,
  Channel,
  ChannelCommand,
  ChannelDraft,
  ChannelPage,
  ChannelSummary,
  ClientAgentSummary,
  OpenBotDesktopApi,
  UpdateAgentInput,
} from "@openbot/contracts/ipc";
import { translateFor } from "@openbot/i18n";
import { createOpenBotLogger } from "@openbot/logging";
import type { Locator, Page } from "playwright-core";
import { assertMutationAllowed, connectToDevApp } from "./dev-automation/cdp-client";
import { type DevInstanceRecord, readDevInstanceRecords } from "./dev-automation/instance-registry";

export { argument } from "./script-arguments";

declare global {
  interface Window {
    openbot: OpenBotDesktopApi;
  }
}

export const WAIT_MS = 180_000;
export const LONG_PROMPT = "Write a numbered list of 300 short facts about rivers, one per line. Do not use tools.";
export const SHORT_PROMPT = "Reply with the single word ready. Do not use tools.";

export const threadMenuButton = (page: Page): Locator => page.locator(".agent-threads-menu-button");

export interface ChannelE2e {
  page: Page;
  instance: DevInstanceRecord;
  close: () => Promise<void>;
}

export async function connectChannelE2e(command: string, service: "app" | "test-client" = "app"): Promise<ChannelE2e> {
  const instances = readDevInstanceRecords().filter(
    (record) => record.service === service && resolve(record.projectRoot) === resolve(process.cwd()),
  );
  assert.equal(instances.length, 1, `Start one dev ${service} for this worktree first.`);
  const instance = instances[0];
  assert.ok(instance);
  assertMutationAllowed({
    command,
    allowMutations: process.argv.includes("--allow-mutations"),
    instanceNamed: true,
    target: instance.instanceId,
  });
  const session = await connectToDevApp(instance.remoteDebuggingPort, createOpenBotLogger(command), {
    expectedRendererPort: instance.rendererPort,
    ownerPid: instance.pid,
  });
  return { page: session.page, instance, close: session.close };
}

export function writeReport(name: string, report: unknown): string {
  const out = resolve(import.meta.dirname, `../.openbot-build/${name}`);
  mkdirSync(out, { recursive: true });
  const path = resolve(out, "report.json");
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  return path;
}

export async function waitFor<T>(
  page: Page,
  label: string,
  read: () => Promise<T>,
  ready: (value: T) => boolean,
  timeoutMs = WAIT_MS,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  for (;;) {
    last = await read();
    if (ready(last)) return last;
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}. Last value: ${JSON.stringify(last)}`);
    await page.waitForTimeout(250);
  }
}

export async function readConcurrentAgent(page: Page, agentId: string): Promise<ClientAgentSummary> {
  const agent = await page.evaluate(async (id) => {
    const found = (await window.openbot.agent.listAgents()).find((candidate) => candidate.id === id);
    if (!found) throw new Error(`Unknown agent: ${id}`);
    return found;
  }, agentId);
  assert.ok(isAgentProvider(agent.provider), `The agent ${agentId} has a provider that this build does not know.`);
  assert.ok(
    agentProviderDescriptor(agent.provider).concurrentTurns,
    `${agent.provider} runs one turn at a time. Choose an agent on another provider.`,
  );
  return agent;
}

export async function openAgent(page: Page, name: string, timeout: number): Promise<void> {
  const english = translateFor("en");
  await page
    .getByRole("navigation", { name: english("sidebar.nav.label") })
    .getByRole("button", { name: new RegExp(`^${RegExp.escape(name)}[,.]`) })
    .first()
    .click();
  await page
    .getByRole("button", { name: english("conversation.threads.new"), exact: true })
    .first()
    .waitFor({ timeout });
}

export async function interruptOwnChat(page: Page, agentId: string): Promise<void> {
  const queue = await page.evaluate((id) => window.openbot.agent.listQueue(id), agentId).catch(() => null);
  for (const { turnId, status } of queue?.deliveries ?? [])
    if (turnId && (status === "starting" || status === "running"))
      await page.evaluate((input) => window.openbot.agent.interrupt(input), { agentId, turnId }).catch(() => undefined);
}

export class ChannelClient {
  readonly created: string[] = [];
  constructor(readonly page: Page) {}

  async agents(): Promise<AgentSummary[]> {
    const agents = await this.page.evaluate(() => window.openbot.agent.listAgents());
    return agents.filter((agent): agent is AgentSummary => isAgentProvider(agent.provider));
  }

  list(): Promise<ChannelSummary[]> {
    return this.page.evaluate(() => window.openbot.agent.listChannels());
  }

  async summary(channelId: string): Promise<ChannelSummary> {
    const summary = (await this.list()).find((channel) => channel.id === channelId);
    assert.ok(summary, `Channel ${channelId} is not in the list.`);
    return summary;
  }

  read(channelId: string): Promise<ChannelPage> {
    return this.page.evaluate((id) => window.openbot.agent.readChannel({ channelId: id }), channelId);
  }

  command(command: ChannelCommand): Promise<Channel> {
    return this.page.evaluate((input) => window.openbot.agent.channelCommand(input), command);
  }

  async create(name: string, members: string[], leadAgentId: string | null): Promise<Channel> {
    const draft: ChannelDraft = {
      name,
      title: "",
      instructions: "An end-to-end test channel. Keep each answer short.",
      members: members.map((agentId) => ({ agentId })),
      leadAgentId,
    };
    const channel = await this.command({
      type: "save",
      operationId: crypto.randomUUID(),
      channelId: crypto.randomUUID(),
      draft,
    });
    this.created.push(channel.id);
    return channel;
  }

  send(channelId: string, text: string, recipientAgentId: string | null): Promise<Channel> {
    return this.command({
      type: "send",
      operationId: crypto.randomUUID(),
      channelId,
      text,
      recipientAgentId,
      replyToMessageId: null,
      attachmentDraftIds: [],
    });
  }

  stopTask(channelId: string, taskId: string) {
    return this.command({ type: "stop", operationId: crypto.randomUUID(), channelId, taskId, recipientAgentId: null });
  }

  update(agentId: string, change: Omit<UpdateAgentInput, "agentId">): Promise<ClientAgentSummary> {
    return this.page.evaluate((input) => window.openbot.agent.updateAgent(input), { agentId, ...change });
  }

  async cleanup(): Promise<void> {
    for (const channelId of this.created) {
      const page = await this.read(channelId).catch(() => null);
      for (const task of page?.tasks ?? [])
        if (task.state === "queued" || task.state === "running" || task.state === "waiting")
          await this.stopTask(channelId, task.id).catch(() => undefined);
      await this.command({ type: "archive", operationId: crypto.randomUUID(), channelId }).catch(() => undefined);
      await this.page.evaluate((id) => window.openbot.agent.deleteChannel(id), channelId).catch(() => undefined);
    }
  }
}
