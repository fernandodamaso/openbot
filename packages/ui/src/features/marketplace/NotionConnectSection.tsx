import { MCP_GRANT_AGENT_LIMIT, type McpManagementState } from "@openbot/contracts/openbot-mcp";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  Bot,
  Button,
  Check,
  ConfirmDialog,
  CopyButton,
  ExternalLink,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  RadioGroup,
  SettingsSection,
  Spinner,
  Text,
  TriangleAlert,
  Webhook,
} from "@openbot/ui";
import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { useText } from "../../text";
import { AgentSearchSelect } from "../agents/AgentSearchSelect";
import {
  createNotionWebhookVerification,
  type NotionVerificationUiState,
} from "../conversation/notion-webhook-verification";
import { LogoTile, StatusPill, Stepper, WizardDialog } from "../settings/IntegrationLayout";
import { AgentSearchList } from "./MarketplaceAgentsDialog";
import type {
  MarketplaceAgent,
  MarketplaceNotionConnect,
  NotionWebhookEventChoice,
  NotionWebhookRoutineSummary,
} from "./marketplace-model";
import { PluginIcon } from "./PluginIcon";

const NOTION_HOME_URL = "https://www.notion.so";
const NOTION_INTEGRATIONS_URL = "https://www.notion.so/profile/integrations";

type McpGrantRow = McpManagementState["grants"][number];

type AiWizardState =
  | { step: 0; off: ReadonlySet<string>; busy: boolean; error: string | null }
  | { step: 1; url: string; apiKey: string };

type WebhookWizardState =
  | { step: 0; agentId: string; event: NotionWebhookEventChoice; busy: boolean; error: string | null }
  | { step: 1; routine: NotionWebhookRoutineSummary };

function aiStep0(state: AiWizardState): Extract<AiWizardState, { step: 0 }> | undefined {
  return state.step === 0 ? state : undefined;
}

function aiStep1(state: AiWizardState): Extract<AiWizardState, { step: 1 }> | undefined {
  return state.step === 1 ? state : undefined;
}

function webhookStep0(state: WebhookWizardState): Extract<WebhookWizardState, { step: 0 }> | undefined {
  return state.step === 0 ? state : undefined;
}

function webhookStep1(state: WebhookWizardState): Extract<WebhookWizardState, { step: 1 }> | undefined {
  return state.step === 1 ? state : undefined;
}

function webhookVerifyReady(
  verify: NotionVerificationUiState,
): Extract<NotionVerificationUiState, { phase: "ready" }> | undefined {
  return verify.phase === "ready" ? verify : undefined;
}

function webhookVerifyExpired(
  verify: NotionVerificationUiState,
): Extract<NotionVerificationUiState, { phase: "expired" }> | undefined {
  return verify.phase === "expired" ? verify : undefined;
}

function isNotionMcpGrant(grant: McpGrantRow): boolean {
  return grant.remote === true && (grant.name === "notion" || grant.name.startsWith("notion-"));
}

function CredentialField(props: {
  label: string;
  value: string;
  copyLabel: string;
  copiedLabel: string;
  note?: string | undefined;
}) {
  return (
    <div class="notion-connect-credential">
      <span class="notion-connect-credential-label">{props.label}</span>
      <div class="notion-connect-field-box">
        <code class="notion-connect-code" dir="ltr" title={props.value}>
          {props.value}
        </code>
        <CopyButton
          value={props.value}
          label={props.copyLabel}
          copiedLabel={props.copiedLabel}
          variant="secondary"
          size="xs"
        />
      </div>
      <Show when={props.note}>
        {(note) => (
          <Text as="p" variant="caption" tone="muted">
            {note()}
          </Text>
        )}
      </Show>
    </div>
  );
}

function StepList(props: { steps: readonly string[] }) {
  return (
    <ol class="notion-connect-steps">
      <For each={props.steps}>
        {(step, index) => (
          <li>
            <span class="marketplace-x-how-index" aria-hidden="true">
              {index() + 1}
            </span>
            <Text as="span" variant="body-sm" tone="secondary">
              {step}
            </Text>
          </li>
        )}
      </For>
    </ol>
  );
}

export interface NotionConnectSectionProps {
  connect: MarketplaceNotionConnect;
  agents: readonly MarketplaceAgent[];
  activeAgentId: string;
  iconUrl: string | null;
  onOpenUrl: (url: string) => void;
}

export function NotionConnectSection(props: NotionConnectSectionProps) {
  const { t, errorMessage } = useText();
  const [mcpState, setMcpState] = createSignal<McpManagementState | null>(null);
  const [mcpLoading, setMcpLoading] = createSignal(false);
  const [webhooks, setWebhooks] = createSignal<readonly NotionWebhookRoutineSummary[]>([]);
  const [webhookSupported, setWebhookSupported] = createSignal(false);
  const [webhooksLoading, setWebhooksLoading] = createSignal(false);
  const [webhooksError, setWebhooksError] = createSignal(false);
  const [verifiedRoutineIds, setVerifiedRoutineIds] = createSignal<ReadonlySet<string>>(new Set());
  const [aiWizard, setAiWizard] = createSignal<AiWizardState | null>(null);
  const [webhookWizard, setWebhookWizard] = createSignal<WebhookWizardState | null>(null);
  const [revokingGrant, setRevokingGrant] = createSignal<{ name: string; busy: boolean; error: string | null } | null>(
    null,
  );
  const [removingRoutine, setRemovingRoutine] = createSignal<{
    routine: NotionWebhookRoutineSummary;
    busy: boolean;
    error: string | null;
  } | null>(null);

  const notionGrant = createMemo(() => mcpState()?.grants.find(isNotionMcpGrant) ?? null);
  const canRemoteMcp = createMemo(() => Boolean(mcpState()?.publicRelay || mcpState()?.publicOrigin));
  const notionRoutine = createMemo(() => webhooks()[0] ?? null);
  const notionRoutineVerified = createMemo(() => {
    const routine = notionRoutine();
    return Boolean(routine && verifiedRoutineIds().has(routine.id));
  });

  let loadRun = 0;
  let urlRefreshInFlight = false;
  let activeVerifyRoutineId: string | null = null;

  async function refreshPendingWebhookUrl(routineId: string): Promise<void> {
    const webhook = props.connect.webhook;
    if (!webhook || urlRefreshInFlight) return;
    urlRefreshInFlight = true;
    const run = loadRun;
    try {
      const next = await webhook.list();
      if (run !== loadRun) return;
      setWebhookSupported(next.supported);
      setWebhooks(next.routines);
      setWebhooksError(false);
      const updated = next.routines.find((item) => item.id === routineId);
      if (updated) {
        setWebhookWizard((current) =>
          current?.step === 1 && current.routine.id === routineId ? { step: 1, routine: updated } : current,
        );
      }
    } catch {
      return;
    } finally {
      urlRefreshInFlight = false;
    }
  }

  const notionVerify = createNotionWebhookVerification({
    errorMessage: (cause) => errorMessage(cause, t("routine.webhook.notionFailed")),
    onReady: () => {
      const routineId = activeVerifyRoutineId;
      if (routineId) {
        setVerifiedRoutineIds((previous) => new Set([...previous, routineId]));
      }
    },
    onPoll: () => {
      const current = webhookWizard();
      if (current?.step === 1 && !current.routine.url) void refreshPendingWebhookUrl(current.routine.id);
    },
  });

  async function loadMcp(run: number): Promise<McpManagementState | null> {
    const mcp = props.connect.mcp;
    if (!mcp) {
      setMcpState(null);
      setMcpLoading(false);
      return null;
    }
    setMcpLoading(true);
    try {
      const next = await mcp.list();
      if (run !== loadRun) return null;
      setMcpState(next);
      return next;
    } catch {
      return null;
    } finally {
      if (run === loadRun) setMcpLoading(false);
    }
  }

  async function loadWebhooks(run: number): Promise<void> {
    const webhook = props.connect.webhook;
    if (!webhook) {
      setWebhookSupported(false);
      setWebhooks([]);
      setWebhooksError(false);
      setWebhooksLoading(false);
      return;
    }
    setWebhooksLoading(true);
    setWebhooksError(false);
    try {
      const next = await webhook.list();
      if (run !== loadRun) return;
      setWebhookSupported(next.supported);
      setWebhooks(next.routines);
      setWebhooksError(false);
    } catch {
      if (run === loadRun) {
        setWebhookSupported(true);
        setWebhooks([]);
        setWebhooksError(true);
      }
    } finally {
      if (run === loadRun) setWebhooksLoading(false);
    }
  }

  createEffect(
    () => props.connect.serverId,
    () => {
      loadRun += 1;
      const run = loadRun;
      activeVerifyRoutineId = null;
      notionVerify.cancel();
      setAiWizard(null);
      setWebhookWizard(null);
      setRevokingGrant(null);
      setRemovingRoutine(null);
      setMcpState(null);
      setWebhookSupported(false);
      setWebhooks([]);
      setWebhooksError(false);
      setVerifiedRoutineIds(new Set<string>());
      void loadMcp(run);
      void loadWebhooks(run);
    },
  );

  createEffect(
    () => ({ serverId: props.connect.serverId, hasMcp: Boolean(props.connect.mcp) }),
    ({ hasMcp }, previous) => {
      if (!previous || previous.serverId !== props.connect.serverId) return;
      if (!hasMcp) setAiWizard(null);
      void loadMcp(loadRun);
    },
  );

  createEffect(
    () => ({ serverId: props.connect.serverId, hasWebhook: Boolean(props.connect.webhook) }),
    ({ hasWebhook }, previous) => {
      if (!previous || previous.serverId !== props.connect.serverId) return;
      if (!hasWebhook) {
        activeVerifyRoutineId = null;
        notionVerify.cancel();
        setWebhookWizard(null);
      }
      void loadWebhooks(loadRun);
    },
  );

  function openAiWizard(): void {
    const initialOff = new Set<string>();
    if (props.agents.length > MCP_GRANT_AGENT_LIMIT) {
      const keep = props.agents.find((agent) => agent.id === props.activeAgentId)?.id ?? props.agents[0]?.id;
      for (const agent of props.agents) {
        if (agent.id !== keep) initialOff.add(agent.id);
      }
    }
    setAiWizard({ step: 0, off: initialOff, busy: false, error: null });
    if (!mcpState()) void loadMcp(loadRun);
  }

  async function createAiConnection(): Promise<void> {
    const current = aiWizard();
    const mcp = props.connect.mcp;
    if (current?.step !== 0 || current.busy || !mcp) return;
    const chosen = props.agents.filter((agent) => !current.off.has(agent.id)).map((agent) => agent.id);
    if (chosen.length === 0) {
      setAiWizard({ ...current, error: t("marketplace.notion.ai.pickAgent") });
      return;
    }
    if (chosen.length > MCP_GRANT_AGENT_LIMIT) {
      setAiWizard({ ...current, error: t("server.mcp.agentLimit", { limit: MCP_GRANT_AGENT_LIMIT }) });
      return;
    }
    setAiWizard({ ...current, busy: true, error: null });
    try {
      const created = await mcp.create(chosen);
      setMcpState(created);
      const connection = created.connection;
      if (!connection) throw new Error(t("marketplace.notion.ai.createFailed"));
      setAiWizard({ step: 1, url: connection.url, apiKey: connection.apiKey });
    } catch (cause) {
      setAiWizard({
        ...current,
        busy: false,
        error: errorMessage(cause, t("marketplace.notion.ai.createFailed")),
      });
    }
  }

  async function confirmRevokeGrant(): Promise<void> {
    const target = revokingGrant();
    const mcp = props.connect.mcp;
    if (!target || target.busy || !mcp) return;
    setRevokingGrant({ ...target, busy: true, error: null });
    try {
      const next = await mcp.revoke(target.name);
      setMcpState(next);
      setRevokingGrant(null);
    } catch (cause) {
      setRevokingGrant({
        ...target,
        busy: false,
        error: errorMessage(cause, t("marketplace.notion.ai.disconnectFailed")),
      });
    }
  }

  function openWebhookWizard(): void {
    const defaultAgent =
      props.agents.find((agent) => agent.id === props.activeAgentId)?.id ?? props.agents[0]?.id ?? "";
    notionVerify.reset();
    setWebhookWizard({
      step: 0,
      agentId: defaultAgent,
      event: "comments",
      busy: false,
      error: null,
    });
  }

  async function startWebhookVerification(routine: NotionWebhookRoutineSummary): Promise<void> {
    const webhook = props.connect.webhook;
    if (!webhook) return;
    activeVerifyRoutineId = routine.id;
    setWebhookWizard({ step: 1, routine });
    if (!routine.url) void refreshPendingWebhookUrl(routine.id);
    await notionVerify.start((action) => webhook.verify(routine, action));
  }

  async function createWebhookRoutine(): Promise<void> {
    const current = webhookWizard();
    const webhook = props.connect.webhook;
    if (current?.step !== 0 || current.busy || !webhook) return;
    if (!current.agentId) {
      setWebhookWizard({ ...current, error: t("marketplace.notion.webhook.pickAgent") });
      return;
    }
    setWebhookWizard({ ...current, busy: true, error: null });
    try {
      const created = await webhook.create({
        agentId: current.agentId,
        event: current.event,
      });
      setWebhooks((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
      await startWebhookVerification(created);
    } catch (cause) {
      setWebhookWizard({
        ...current,
        busy: false,
        error: errorMessage(cause, t("marketplace.notion.webhook.createFailed")),
      });
    }
  }

  function closeWebhookWizard(): void {
    activeVerifyRoutineId = null;
    notionVerify.cancel();
    setWebhookWizard(null);
  }

  async function confirmRemoveRoutine(): Promise<void> {
    const target = removingRoutine();
    const webhook = props.connect.webhook;
    if (!target || target.busy || !webhook) return;
    setRemovingRoutine({ ...target, busy: true, error: null });
    try {
      await webhook.remove(target.routine);
      setWebhooks((prev) => prev.filter((item) => item.id !== target.routine.id));
      setRemovingRoutine(null);
    } catch (cause) {
      setRemovingRoutine({
        ...target,
        busy: false,
        error: errorMessage(cause, t("marketplace.notion.webhook.removeFailed")),
      });
    }
  }

  const aiSteps = () => [t("marketplace.notion.ai.stepAgents"), t("marketplace.notion.ai.stepAdd")];
  const webhookSteps = () => [t("marketplace.notion.webhook.stepEvents"), t("marketplace.notion.webhook.stepVerify")];

  return (
    <>
      <Show when={props.connect.mcp || webhookSupported()}>
        <SettingsSection
          title={t("marketplace.notion.sectionTitle")}
          description={t("marketplace.notion.sectionDescription")}
        >
          <ItemGroup class="settings-modal-card">
            <Show when={props.connect.mcp}>
              <Item class="settings-modal-row">
                <ItemMedia>
                  <LogoTile>
                    <Bot aria-hidden="true" />
                  </LogoTile>
                </ItemMedia>
                <ItemContent>
                  <ItemTitle class="notion-connect-row-title">
                    <span>{t("marketplace.notion.ai.title")}</span>
                    <Show when={notionGrant()}>
                      <StatusPill status="connected" label={t("marketplace.app.connected")} />
                    </Show>
                  </ItemTitle>
                  <ItemDescription>
                    <Show when={notionGrant()} fallback={t("marketplace.notion.ai.description")}>
                      {(grant) =>
                        t("marketplace.notion.ai.connectedSummary", {
                          name: grant().name,
                          count: grant().agentIds.length,
                        })
                      }
                    </Show>
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Show
                    when={notionGrant()}
                    fallback={
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={mcpLoading() || props.agents.length === 0}
                        onClick={openAiWizard}
                      >
                        {t("marketplace.notion.ai.connect")}
                      </Button>
                    }
                  >
                    {(grant) => (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setRevokingGrant({ name: grant().name, busy: false, error: null })}
                      >
                        {t("marketplace.app.disconnect.action")}
                      </Button>
                    )}
                  </Show>
                </ItemActions>
              </Item>
            </Show>
            <Show when={props.connect.webhook && webhookSupported()}>
              <Item class="settings-modal-row">
                <ItemMedia>
                  <LogoTile>
                    <Webhook aria-hidden="true" />
                  </LogoTile>
                </ItemMedia>
                <ItemContent>
                  <ItemTitle class="notion-connect-row-title">
                    <span>{t("marketplace.notion.webhook.title")}</span>
                    <Show when={notionRoutineVerified()}>
                      <StatusPill status="connected" label={t("marketplace.app.connected")} />
                    </Show>
                  </ItemTitle>
                  <ItemDescription>
                    <Show when={notionRoutine()} fallback={t("marketplace.notion.webhook.description")}>
                      {(routine) =>
                        t("marketplace.notion.webhook.connectedSummary", {
                          agent: routine().agentName,
                          routine: routine().name,
                        })
                      }
                    </Show>
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Show
                    when={!webhooksError()}
                    fallback={
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={webhooksLoading()}
                        onClick={() => void loadWebhooks(loadRun)}
                      >
                        {t("common.tryAgain")}
                      </Button>
                    }
                  >
                    <Show
                      when={notionRoutine()}
                      fallback={
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={webhooksLoading() || props.agents.length === 0}
                          onClick={openWebhookWizard}
                        >
                          {t("marketplace.notion.webhook.setup")}
                        </Button>
                      }
                    >
                      {(routine) => (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void startWebhookVerification(routine())}
                          >
                            {t("marketplace.notion.webhook.verifyAgain")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setRemovingRoutine({ routine: routine(), busy: false, error: null })}
                          >
                            {t("common.remove")}
                          </Button>
                        </>
                      )}
                    </Show>
                  </Show>
                </ItemActions>
              </Item>
            </Show>
          </ItemGroup>
        </SettingsSection>
      </Show>

      <Show when={aiWizard()}>
        {(state) => (
          <WizardDialog
            open={true}
            wide
            closeLabel={t("common.close")}
            closeDisabled={aiStep0(state())?.busy === true}
            dismissible={aiStep0(state())?.busy !== true}
            onClose={() => setAiWizard(null)}
            logo={<PluginIcon iconUrl={props.iconUrl} />}
            link={state().step === 1 ? "connected" : "connecting"}
            stepper={<Stepper steps={aiSteps()} current={state().step} label={t("marketplace.notion.ai.stepsLabel")} />}
            title={state().step === 0 ? t("marketplace.notion.ai.chooseTitle") : t("marketplace.notion.ai.addTitle")}
            description={
              state().step === 0
                ? t("marketplace.notion.ai.chooseDescription")
                : t("marketplace.notion.ai.addDescription")
            }
            footer={
              <Show
                when={state().step === 0}
                fallback={
                  <>
                    <Button type="button" variant="outline" onClick={() => props.onOpenUrl(NOTION_HOME_URL)}>
                      <ExternalLink aria-hidden="true" />
                      {t("marketplace.notion.ai.openNotion")}
                    </Button>
                    <Button type="button" onClick={() => setAiWizard(null)}>
                      {t("common.done")}
                    </Button>
                  </>
                }
              >
                <Button
                  type="button"
                  variant="outline"
                  disabled={aiStep0(state())?.busy === true}
                  onClick={() => setAiWizard(null)}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  disabled={!canRemoteMcp() || aiStep0(state())?.busy === true}
                  loading={aiStep0(state())?.busy === true}
                  loadingLabel={t("marketplace.notion.ai.creating")}
                  onClick={() => void createAiConnection()}
                >
                  {t("common.continue")}
                </Button>
              </Show>
            }
          >
            <Switch>
              <Match when={aiStep0(state())}>
                {(step0) => (
                  <div class="notion-connect-wizard-body">
                    <Show when={!canRemoteMcp()}>
                      <Alert tone="warning" role="alert">
                        <AlertIcon>
                          <TriangleAlert />
                        </AlertIcon>
                        <AlertContent>
                          <AlertTitle>{t("marketplace.notion.ai.publishTitle")}</AlertTitle>
                          <AlertDescription>{t("marketplace.notion.ai.publishDescription")}</AlertDescription>
                        </AlertContent>
                      </Alert>
                    </Show>
                    <Show when={step0().error}>
                      {(message) => (
                        <Text as="p" variant="caption" tone="danger" role="alert">
                          {message()}
                        </Text>
                      )}
                    </Show>
                    <AgentSearchList
                      agents={props.agents}
                      label={t("marketplace.notion.ai.agentsLabel")}
                      checked={(agentId) => !step0().off.has(agentId)}
                      set={(agents, on) => {
                        const next = new Set(step0().off);
                        if (on) {
                          let selectedCount = props.agents.filter((agent) => !next.has(agent.id)).length;
                          let capped = false;
                          for (const agent of agents) {
                            if (!next.has(agent.id)) continue;
                            if (selectedCount >= MCP_GRANT_AGENT_LIMIT) {
                              capped = true;
                              continue;
                            }
                            next.delete(agent.id);
                            selectedCount += 1;
                          }
                          setAiWizard({
                            ...step0(),
                            off: next,
                            error: capped ? t("server.mcp.agentLimit", { limit: MCP_GRANT_AGENT_LIMIT }) : null,
                          });
                        } else {
                          for (const agent of agents) next.add(agent.id);
                          setAiWizard({ ...step0(), off: next, error: null });
                        }
                      }}
                      blocked={(agent) =>
                        step0().off.has(agent.id) &&
                        props.agents.filter((one) => !step0().off.has(one.id)).length >= MCP_GRANT_AGENT_LIMIT
                      }
                      note={() => undefined}
                    />
                    <Text as="p" variant="caption" tone="muted">
                      {t("marketplace.notion.ai.permissionsNote")}
                    </Text>
                  </div>
                )}
              </Match>
              <Match when={aiStep1(state())}>
                {(step1) => (
                  <div class="notion-connect-wizard-body">
                    <CredentialField
                      label={t("marketplace.notion.ai.serverUrl")}
                      value={step1().url}
                      copyLabel={t("marketplace.notion.ai.copyUrl")}
                      copiedLabel={t("common.copied")}
                    />
                    <CredentialField
                      label={t("marketplace.notion.ai.apiKey")}
                      value={step1().apiKey}
                      copyLabel={t("marketplace.notion.ai.copyKey")}
                      copiedLabel={t("common.copied")}
                      note={t("marketplace.notion.ai.apiKeyNote")}
                    />
                    <StepList
                      steps={[
                        t("marketplace.notion.ai.step1"),
                        t("marketplace.notion.ai.step2"),
                        t("marketplace.notion.ai.step3"),
                      ]}
                    />
                  </div>
                )}
              </Match>
            </Switch>
          </WizardDialog>
        )}
      </Show>

      <Show when={webhookWizard()}>
        {(state) => (
          <WizardDialog
            open={true}
            wide
            closeLabel={t("common.close")}
            closeDisabled={webhookStep0(state())?.busy === true}
            dismissible={webhookStep0(state())?.busy !== true}
            onClose={closeWebhookWizard}
            logo={<PluginIcon iconUrl={props.iconUrl} />}
            link={state().step === 1 && notionVerify.state().phase === "ready" ? "connected" : "connecting"}
            stepper={
              <Stepper
                steps={webhookSteps()}
                current={state().step}
                label={t("marketplace.notion.webhook.stepsLabel")}
              />
            }
            title={
              state().step === 0
                ? t("marketplace.notion.webhook.chooseTitle")
                : t("marketplace.notion.webhook.verifyTitle")
            }
            description={
              state().step === 0
                ? t("marketplace.notion.webhook.chooseDescription")
                : t("marketplace.notion.webhook.verifyDescription")
            }
            footer={
              <Show
                when={state().step === 0}
                fallback={
                  <>
                    <Button type="button" variant="outline" onClick={() => props.onOpenUrl(NOTION_INTEGRATIONS_URL)}>
                      <ExternalLink aria-hidden="true" />
                      {t("marketplace.notion.webhook.openIntegrations")}
                    </Button>
                    <Button type="button" onClick={closeWebhookWizard}>
                      {t("common.done")}
                    </Button>
                  </>
                }
              >
                <Button
                  type="button"
                  variant="outline"
                  disabled={webhookStep0(state())?.busy === true}
                  onClick={closeWebhookWizard}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  disabled={webhookStep0(state())?.busy === true}
                  loading={webhookStep0(state())?.busy === true}
                  loadingLabel={t("common.saving")}
                  onClick={() => void createWebhookRoutine()}
                >
                  {t("common.continue")}
                </Button>
              </Show>
            }
          >
            <Switch>
              <Match when={webhookStep0(state())}>
                {(step0) => (
                  <div class="notion-connect-wizard-body">
                    <Show when={step0().error}>
                      {(message) => (
                        <Text as="p" variant="caption" tone="danger" role="alert">
                          {message()}
                        </Text>
                      )}
                    </Show>
                    <div class="notion-connect-group">
                      <span class="notion-connect-credential-label">{t("marketplace.notion.webhook.agentLabel")}</span>
                      <AgentSearchSelect
                        agents={props.agents}
                        agentId={step0().agentId}
                        caption={props.agents.find((agent) => agent.id === step0().agentId)?.title.trim() || undefined}
                        label={t("marketplace.notion.webhook.agentLabel")}
                        variant="outline"
                        class="notion-connect-agent-select"
                        menuClass="notion-connect-agent-menu"
                        onChange={(agentId) => setWebhookWizard({ ...step0(), agentId, error: null })}
                      />
                    </div>
                    <div class="notion-connect-group">
                      <span class="notion-connect-credential-label">{t("marketplace.notion.webhook.eventsLabel")}</span>
                      <RadioGroup.Root
                        class="settings-mobile-route-choice"
                        aria-label={t("marketplace.notion.webhook.eventsLabel")}
                        value={step0().event}
                        onChange={(value) =>
                          setWebhookWizard({
                            ...step0(),
                            event: value === "tasks" ? "tasks" : "comments",
                            error: null,
                          })
                        }
                      >
                        <RadioGroup.Item class="settings-mobile-route-option" value="comments">
                          <RadioGroup.ItemInput />
                          <RadioGroup.ItemControl class="settings-mobile-route-card">
                            <span class="settings-mobile-route-dot" aria-hidden="true" />
                            <span class="settings-mobile-route-text">
                              <RadioGroup.ItemLabel class="settings-mobile-route-name">
                                {t("marketplace.notion.webhook.commentsLabel")}
                              </RadioGroup.ItemLabel>
                              <RadioGroup.ItemDescription class="settings-mobile-route-hint">
                                {t("marketplace.notion.webhook.commentsHint")}
                              </RadioGroup.ItemDescription>
                            </span>
                          </RadioGroup.ItemControl>
                        </RadioGroup.Item>
                        <RadioGroup.Item class="settings-mobile-route-option" value="tasks">
                          <RadioGroup.ItemInput />
                          <RadioGroup.ItemControl class="settings-mobile-route-card">
                            <span class="settings-mobile-route-dot" aria-hidden="true" />
                            <span class="settings-mobile-route-text">
                              <RadioGroup.ItemLabel class="settings-mobile-route-name">
                                {t("marketplace.notion.webhook.tasksLabel")}
                              </RadioGroup.ItemLabel>
                              <RadioGroup.ItemDescription class="settings-mobile-route-hint">
                                {t("marketplace.notion.webhook.tasksHint")}
                              </RadioGroup.ItemDescription>
                            </span>
                          </RadioGroup.ItemControl>
                        </RadioGroup.Item>
                      </RadioGroup.Root>
                    </div>
                  </div>
                )}
              </Match>
              <Match when={webhookStep1(state())}>
                {(step1) => {
                  const verify = () => notionVerify.state();
                  return (
                    <div class="notion-connect-wizard-body">
                      <Show
                        when={step1().routine.url}
                        fallback={
                          <div class="notion-connect-credential">
                            <span class="notion-connect-credential-label">
                              {t("marketplace.notion.webhook.urlLabel")}
                            </span>
                            <Text as="p" variant="caption" tone="muted" role="status">
                              {t("routine.webhook.urlPending")}
                            </Text>
                          </div>
                        }
                      >
                        {(url) => (
                          <CredentialField
                            label={t("marketplace.notion.webhook.urlLabel")}
                            value={url()}
                            copyLabel={t("marketplace.notion.ai.copyUrl")}
                            copiedLabel={t("common.copied")}
                          />
                        )}
                      </Show>
                      <StepList
                        steps={[
                          t("marketplace.notion.webhook.step1"),
                          t("marketplace.notion.webhook.step2"),
                          t("marketplace.notion.webhook.step3"),
                        ]}
                      />
                      <div
                        class="notion-connect-verify-box"
                        data-state={verify().phase === "starting" ? "waiting" : verify().phase}
                        role="status"
                      >
                        <Switch>
                          <Match when={verify().phase === "starting" || verify().phase === "waiting"}>
                            <div class="notion-connect-verify-waiting">
                              <Spinner />
                              <span>{t("marketplace.notion.webhook.waiting")}</span>
                            </div>
                          </Match>
                          <Match when={webhookVerifyReady(verify())}>
                            {(ready) => (
                              <div class="notion-connect-credential">
                                <div class="notion-connect-verify-ready">
                                  <span class="notion-connect-verify-badge" aria-hidden="true">
                                    <Check size={12} />
                                  </span>
                                  <strong>{t("marketplace.notion.webhook.readyTitle")}</strong>
                                </div>
                                <div class="notion-connect-field-box">
                                  <code class="notion-connect-code" dir="ltr" title={ready().token}>
                                    {ready().token}
                                  </code>
                                  <CopyButton
                                    value={ready().token}
                                    label={t("marketplace.notion.ai.copyKey")}
                                    copiedLabel={t("common.copied")}
                                    variant="secondary"
                                    size="xs"
                                  />
                                </div>
                                <Text as="p" variant="caption" tone="muted">
                                  {t("routine.webhook.notionReady")}
                                </Text>
                              </div>
                            )}
                          </Match>
                          <Match when={webhookVerifyExpired(verify())}>
                            {(expired) => (
                              <div class="notion-connect-verify-expired">
                                <Text as="p" variant="caption" tone="warning">
                                  {expired().error ?? t("routine.webhook.notionExpired")}
                                </Text>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void startWebhookVerification(step1().routine)}
                                >
                                  {t("common.tryAgain")}
                                </Button>
                              </div>
                            )}
                          </Match>
                        </Switch>
                      </div>
                    </div>
                  );
                }}
              </Match>
            </Switch>
          </WizardDialog>
        )}
      </Show>

      <ConfirmDialog
        open={revokingGrant() !== null}
        title={t("marketplace.notion.ai.disconnectTitle")}
        description={t("marketplace.notion.ai.disconnectDescription")}
        confirmLabel={t("marketplace.app.disconnect.action")}
        cancelLabel={t("common.cancel")}
        tone="destructive"
        pending={revokingGrant()?.busy === true}
        error={revokingGrant()?.error ?? undefined}
        onCancel={() => setRevokingGrant(null)}
        onConfirm={() => void confirmRevokeGrant()}
      />

      <ConfirmDialog
        open={removingRoutine() !== null}
        title={t("marketplace.notion.webhook.removeTitle")}
        description={t("marketplace.notion.webhook.removeDescription")}
        confirmLabel={t("common.remove")}
        cancelLabel={t("common.cancel")}
        tone="destructive"
        pending={removingRoutine()?.busy === true}
        error={removingRoutine()?.error ?? undefined}
        onCancel={() => setRemovingRoutine(null)}
        onConfirm={() => void confirmRemoveRoutine()}
      />
    </>
  );
}
