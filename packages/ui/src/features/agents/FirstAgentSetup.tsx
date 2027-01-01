import { agentProviderDescriptor } from "@openbot/contracts/agent-providers";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type {
  AccountUsage,
  AgentModelId,
  AgentProviderId,
  AgentReasoningEffort,
  AgentStatus,
  ClientAgentModelOption,
  CustomAgentSummary,
  CustomProviderSummary,
  ProviderRuntimeStatus,
} from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import { Button, Dialog, IconButton, Input, Shuffle, Textarea, X } from "@openbot/ui";
import { createHotkeys } from "@tanstack/solid-hotkeys";
import { createSignal, onSettled, Show } from "solid-js";
import { type AvatarStyle, avatarStyleForSeed } from "../../bloub-avatar";
import { ProviderModelPicker } from "../../components/ProviderModelPicker";
import { createRecentInput, type RecentInputEvent } from "../../recent-input";
import { useText } from "../../text";
import { AgentLookFigure, AgentLookPicker } from "./AgentLookPicker";
import {
  type AgentLook,
  type AgentWithLook,
  lookForKey,
  lookForName,
  lookForSeed,
  type NamedAgentLook,
  randomAgentLook,
  seedInStyle,
} from "./agent-name-avatar";
import { InstructionsLimit, instructionsTooLong } from "./InstructionsLimit";

export interface FirstAgentDraft extends NamedAgentLook {
  purpose: string;
  provider: AgentProviderId;
  model: AgentModelId;
  reasoningEffort?: AgentReasoningEffort | undefined;
  providerAccountId?: string | undefined;
}

export type FirstAgentHost = { kind: "server"; name: string } | { kind: "thisComputer" } | { kind: "thisMac" };

const HOST_LABEL_KEY = {
  thisComputer: "agent.setup.runsOnThisComputer",
  thisMac: "agent.setup.runsOnThisMac",
} as const satisfies Record<Exclude<FirstAgentHost["kind"], "server">, AppTextKey>;

export interface FirstAgentSetupProps {
  value: FirstAgentDraft;
  agents?: readonly AgentWithLook[] | undefined;
  host?: FirstAgentHost | undefined;
  mode?: "first" | "additional";
  dialog?: boolean | undefined;
  submitting?: boolean;
  error?: string | null;
  modelOptions?: ClientAgentModelOption[] | undefined;
  agentStatus?: AgentStatus | undefined;
  accountChoice?: boolean | undefined;
  accountUsage?: AccountUsage | null | undefined;
  runtimeStatuses?: Partial<Record<AgentProviderId, ProviderRuntimeStatus>> | undefined;
  customProviders?: readonly CustomProviderSummary[] | undefined;
  customAgents?: readonly CustomAgentSummary[] | undefined;
  onDownloadProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onCancelProviderDownload?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onConnectProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onAddCustomProvider?: ((trigger: HTMLElement) => void) | undefined;
  onManageProviders?: ((trigger: HTMLElement) => void) | undefined;
  onChange: (value: FirstAgentDraft) => void;
  onSubmit: (value: FirstAgentDraft) => void | Promise<void>;
  onCancel?: (() => void) | undefined;
}

export function createFirstAgentDraft(style: AvatarStyle | null = null): FirstAgentDraft {
  return {
    ...lookForName("", style ?? "plush"),
    name: "",
    purpose: "",
    provider: "codex",
    model: agentProviderDescriptor("codex").defaultModel,
  };
}

const PAGE_INPUT_EVENTS: readonly RecentInputEvent[] = [
  "pointerover",
  "pointermove",
  "pointerdown",
  "keydown",
  "wheel",
  "scroll",
  "focusin",
  "focusout",
];

export function FirstAgentSetup(props: FirstAgentSetupProps) {
  const { t, sourceText } = useText();
  let panel: HTMLElement | undefined;
  const pageInUse = createRecentInput({
    area: () => panel,
    events: PAGE_INPUT_EVENTS,
    inUseAtStart: true,
    inputOutsideAreaStops: false,
  });
  const [pointerInside, setPointerInside] = createSignal(false);
  let nameInput: HTMLInputElement | undefined;
  const hostLabel = (host: FirstAgentHost) =>
    host.kind === "server" ? t("agent.setup.runsOn", { name: host.name }) : t(HOST_LABEL_KEY[host.kind]);
  const shownHost = () => (props.dialog && props.host?.kind !== "server" ? undefined : props.host);
  const typedName = () => props.value.name.trim();
  const started = () => awake() || Boolean(props.value.purpose.trim());
  const canSubmit = () => Boolean(typedName()) && !instructionsTooLong(props.value.purpose) && !props.submitting;
  const awake = () => Boolean(typedName()) || props.value.facePicked === true;
  const title = () => (props.mode === "additional" ? t("agent.setup.titleAdditional") : t("agent.setup.titleFirst"));

  createHotkeys(() =>
    props.dialog
      ? []
      : [
          {
            hotkey: "Escape",
            callback: (event) => {
              if (event.defaultPrevented || panel?.querySelector('[aria-haspopup][aria-expanded="true"]')) return;
              event.preventDefault();
              props.onCancel?.();
            },
            options: {
              enabled: props.mode === "additional" && !props.submitting && Boolean(props.onCancel),
              preventDefault: false,
              stopPropagation: false,
            },
          },
        ],
  );

  onSettled(() => {
    if (!props.dialog) nameInput?.focus({ preventScroll: true });
  });

  function updateDraft(updates: Partial<FirstAgentDraft>): void {
    if (props.submitting) return;
    props.onChange({ ...props.value, ...updates });
  }

  const style = () => avatarStyleForSeed(props.value.avatarSeed);
  const pickFace = (seed: string) => updateDraft({ ...lookForSeed(seed), facePicked: true, faceKey: undefined });

  function rename(name: string): void {
    updateDraft({ name, ...lookForName(name, style(), props.agents), facePicked: false, faceKey: undefined });
  }

  function lookInStyle(next: AvatarStyle): AgentLook {
    const { name, avatarSeed, facePicked, faceKey } = props.value;
    if (!facePicked) return lookForName(name, next, props.agents);
    return faceKey ? lookForKey(faceKey, next, props.agents) : lookForSeed(seedInStyle(avatarSeed, next));
  }

  const changeStyle = (next: AvatarStyle) => updateDraft(lookInStyle(next));

  function shuffle(): void {
    updateDraft({ ...randomAgentLook(style(), props.agents, props.value), facePicked: true });
  }

  const modelOption = (provider: AgentProviderId, model: AgentModelId) =>
    props.modelOptions?.find((option) => option.provider === provider && option.id === model);
  const reasoningEffort = () =>
    props.value.reasoningEffort ?? modelOption(props.value.provider, props.value.model)?.defaultReasoningEffort;

  function selectModel(
    model: AgentModelId,
    provider: AgentProviderId,
    accountId?: string | null,
    effort?: AgentReasoningEffort,
  ): void {
    const kept = effort ?? props.value.reasoningEffort;
    updateDraft({
      model,
      provider,
      providerAccountId: props.accountChoice ? (accountId ?? undefined) : undefined,
      reasoningEffort:
        kept && modelOption(provider, model)?.supportedReasoningEfforts.includes(kept) ? kept : undefined,
    });
  }

  const modelPicker = () => (
    <Show when={props.modelOptions}>
      {(options) => (
        <Show when={props.agentStatus}>
          {(status) => (
            <ProviderModelPicker
              variant="field"
              portalClass="first-agent-model-popover"
              ariaLabel={t("agent.setup.model")}
              provider={props.value.provider}
              value={props.value.model}
              modelOptions={options()}
              agentStatus={status()}
              accountChoice={props.accountChoice === true}
              providerAccountId={props.value.providerAccountId}
              accountUsage={props.accountUsage}
              runtimeStatuses={props.runtimeStatuses}
              customProviders={props.customProviders}
              customAgents={props.customAgents}
              onDownloadProvider={props.onDownloadProvider}
              onCancelProviderDownload={props.onCancelProviderDownload}
              onConnectProvider={props.onConnectProvider}
              onAddCustomProvider={props.onAddCustomProvider}
              onManageProviders={props.onManageProviders}
              disabled={props.submitting}
              reasoningEffort={reasoningEffort()}
              onReasoningEffortChange={(effort) => updateDraft({ reasoningEffort: effort })}
              onChange={selectModel}
            />
          )}
        </Show>
      )}
    </Show>
  );

  const editor = () => (
    <form
      class="first-agent-editor"
      onPointerEnter={() => setPointerInside(true)}
      onPointerLeave={() => setPointerInside(false)}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit()) void props.onSubmit(props.value);
      }}
    >
      <AgentLookFigure followPointer={pointerInside()} look={props.value} awake={awake()} paused={!pageInUse()} />
      <div class="first-agent-group">
        <label class="first-agent-row">
          <span class="first-agent-row-label">{t("agent.setup.name")}</span>
          <Input
            ref={nameInput}
            class="first-agent-name"
            value={props.value.name}
            placeholder={t("agent.setup.nameFallback")}
            maxlength={INPUT_LIMITS.agentName}
            autocomplete="off"
            spellcheck={false}
            required
            disabled={props.submitting}
            onValueChange={rename}
          />
        </label>
        {modelPicker()}
        <Textarea
          class="first-agent-purpose"
          value={props.value.purpose}
          rows={2}
          aria-label={t("agent.setup.purpose")}
          invalid={instructionsTooLong(props.value.purpose)}
          placeholder={t("agent.setup.purpose")}
          disabled={props.submitting}
          onValueChange={(purpose) => updateDraft({ purpose })}
        />
      </div>
      <InstructionsLimit text={props.value.purpose} />
      <AgentLookPicker
        look={props.value}
        awake={awake()}
        disabled={props.submitting}
        onPick={pickFace}
        onStyleChange={changeStyle}
      />
      <Show when={props.error}>
        {(error) => (
          <p class="first-agent-error" role="alert">
            {sourceText(error())}
          </p>
        )}
      </Show>
      <footer class="first-agent-footer">
        <Button
          type="button"
          variant="ghost"
          size="default"
          class="first-agent-random"
          data-cuelume-tap="select"
          disabled={props.submitting}
          onClick={shuffle}
        >
          <Shuffle aria-hidden="true" />
          {t("agentSettings.avatar.shuffle")}
        </Button>
        <Show when={shownHost()}>{(host) => <span class="first-agent-host">{hostLabel(host())}</span>}</Show>
        <Button
          type="submit"
          variant="default"
          size="default"
          disabled={!canSubmit()}
          loading={props.submitting}
          loadingLabel={t("agent.setup.creating")}
        >
          {t("agent.setup.create")}
        </Button>
      </footer>
    </form>
  );

  const closeButton = () => (
    <Show when={props.mode === "additional" && props.onCancel}>
      <IconButton
        variant="ghost"
        label={t("common.close")}
        class="first-agent-close no-drag"
        disabled={props.submitting}
        onClick={() => props.onCancel?.()}
      >
        <X aria-hidden="true" />
      </IconButton>
    </Show>
  );

  return (
    <Show
      when={props.dialog}
      fallback={
        <main ref={panel} class="conversation-panel first-agent-page" aria-labelledby="first-agent-setup-title">
          <div class="window-drag first-agent-page-bar" />
          <div class="first-agent-page-content">
            <div class="first-agent-card">
              <h1 id="first-agent-setup-title" class="first-agent-title">
                {title()}
              </h1>
              {closeButton()}
              {editor()}
            </div>
          </div>
        </main>
      }
    >
      <Dialog.Root
        open={true}
        onOpenChange={(open) => {
          if (!open && !props.submitting) props.onCancel?.();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay class="first-agent-dialog-overlay">
            <Dialog.Content
              ref={panel}
              as="section"
              class="first-agent-card first-agent-dialog"
              onOpenAutoFocus={(event: Event) => {
                event.preventDefault();
                nameInput?.focus({ preventScroll: true });
              }}
              onInteractOutside={(event) => {
                if (started()) event.preventDefault();
              }}
            >
              <Dialog.Title class="first-agent-title">{title()}</Dialog.Title>
              {closeButton()}
              {editor()}
            </Dialog.Content>
          </Dialog.Overlay>
        </Dialog.Portal>
      </Dialog.Root>
    </Show>
  );
}
