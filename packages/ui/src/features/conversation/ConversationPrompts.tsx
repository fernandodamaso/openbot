import type {
  AgentApproval,
  AgentDockSecretVault,
  BrowserPermissionRequest,
  BrowserPreview,
  BrowserTab,
  BrowserTakeoverRequest,
  LocalBrowserSecretResponse,
  MediaApprovalChoice,
  MediaApprovalOffer,
  MediaApprovalRead,
} from "@openbot/contracts/ipc";
import { browserPermissionSite } from "@openbot/contracts/team-protocol/browser-permissions-v1";
import { type AppTextKey, sourceTextValues } from "@openbot/i18n";
import { approvalToolKey } from "@openbot/team-client/approval-tool";
import { type FeedbackApproval, feedbackApproval } from "@openbot/team-client/feedback-approval";
import { approvalIsCut } from "@openbot/team-client/runtime-attention";
import { skillEditsApproval } from "@openbot/team-client/skill-edits-approval";
import type { WholeApprovalControls, WholeApprovalRead } from "@openbot/team-client/whole-approval-reads";
import { workflowChangeApproval } from "@openbot/team-client/workflow-change-approval";
import { classifyFailure } from "@openbot/telemetry";
import { Button, LogIn, Maximize2, toast } from "@openbot/ui";
import { StandingApprovalConfirmation } from "@openbot/ui/components/StandingApprovalConfirmation";
import { BrowserSecretCard } from "@openbot/ui/features/conversation/BrowserSecretCard";
import { BrowserTakeoverPreview } from "@openbot/ui/features/conversation/BrowserTakeoverPreview";
import {
  MediaApprovalCard,
  type MediaApprovalControls,
  type MediaApprovalProgress,
  mediaApprovalCandidate,
} from "@openbot/ui/features/conversation/MediaApprovalCard";
import { type TextValue, useText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, Show, untrack } from "solid-js";
import { ApprovalDetails, ApprovalScopeNote } from "./ApprovalDetails";
import { createAnswerHold, type HoldAnswer } from "./answer-hold";
import { type AppToolCall, appToolCall, appToolInputFields } from "./app-tool-approval";
import { CreditsHoldCard } from "./CreditsHoldCard";
import { ResultWave } from "./ResultWave";
import { type AnswerStep, answerTransition } from "./result-waves";
import { UiBlockCard } from "./ui-blocks/UiBlockCard";
import { WorkflowChangeList } from "./WorkflowChangeList";

export function ApprovalCard(props: {
  approval: AgentApproval;
  onApprove: () => Promise<boolean>;
  onReject: () => Promise<boolean>;
  onAlwaysAllow?: (() => Promise<boolean>) | undefined;
  onAllowForRequest?: (() => Promise<boolean>) | undefined;
  agentName?: string | undefined;
  sending?: boolean | undefined;
  media?: MediaApprovalControls | undefined;
  mediaProgress?: MediaApprovalProgress | undefined;
  wholeApproval?: WholeApprovalControls | undefined;
  onHold?: HoldAnswer;
}) {
  const { t, format, errorMessage, sourceText } = useText();
  const [submitting, setSubmitting] = createSignal(false);
  const [accepting, setAccepting] = createSignal(false);
  const [confirmingAlways, setConfirmingAlways] = createSignal(false);
  let alwaysAllowButton: HTMLButtonElement | undefined;
  const report = createMemo(() => feedbackApproval(props.approval));
  const cut = () => approvalIsCut(props.approval);
  const wholeRead = createMemo(() => (cut() ? props.wholeApproval?.state(props.approval) : undefined));
  const retryWhole = () => {
    props.wholeApproval?.retry(props.approval);
  };
  const appTool = createMemo(() => appToolCall(props.approval));
  const skillEdits = createMemo(() => skillEditsApproval(props.approval));
  const workflow = createMemo(() => (cut() ? null : workflowChangeApproval(props.approval)));
  const cardTitle = () => {
    const change = workflow();
    if (change)
      return change.creates
        ? t("prompt.approval.workflow.createTitle", { title: change.title })
        : t("prompt.approval.workflow.changeTitle", { title: change.title });
    const edits = skillEdits();
    if (edits)
      return edits.replaceWith === null
        ? t("prompt.approval.skill.removeTitle", { skill: edits.skill })
        : t("prompt.approval.skill.replaceTitle", { skill: edits.skill, version: edits.replaceWith });
    const call = appTool();
    const name = props.agentName;
    if (!name) return call ? t("prompt.approval.title.appTool", { ...call }) : t(APPROVAL_TITLE[props.approval.kind]);
    return call
      ? t("status.agent.appConsentQuestion", { name, app: call.app })
      : t(APPROVAL_QUESTION[props.approval.kind], { name });
  };
  const approvalReason = () => {
    const { reason, grantRoot } = props.approval;
    if (!reason) return undefined;
    const outside = grantRoot && sourceTextValues(reason, "status.agent.claudeWriteOutside")?.path === grantRoot;
    return outside ? t("prompt.approval.outsideWorkspace") : sourceText(reason);
  };
  const cardSubtitle = () => {
    const edits = skillEdits();
    if (edits) return t("prompt.approval.skill.editsLost", { files: format.list(edits.files) });
    if (workflow()) return undefined;
    if (!appTool()) return approvalReason();
    return props.agentName ? undefined : t("prompt.approval.appTool.asks");
  };
  const denyLabel = () => {
    if (workflow()) return t("prompt.approval.report.dontSend");
    return skillEdits() ? t("prompt.approval.skill.keepEdits") : t("prompt.approval.deny");
  };
  const allowLabel = () => {
    const change = workflow();
    if (change)
      return change.creates
        ? t("prompt.approval.workflow.create")
        : t("prompt.approval.workflow.approve", { count: change.changes.length });
    const edits = skillEdits();
    if (!edits) return t("prompt.approval.allow");
    return edits.replaceWith === null ? t("skill.confirm.remove") : t("skill.confirm.replace");
  };
  const mediaSource = () => {
    const media = props.media;
    const approval = props.approval;
    return media && mediaApprovalCandidate(approval) && !approvalIsCut(approval)
      ? { read: media.read, approval: { ...approval } }
      : null;
  };
  const [mediaRead, setMediaRead] = createSignal<MediaApprovalRead | null | undefined>(
    untrack(() => (mediaSource() ? undefined : null)),
  );
  createEffect(mediaSource, (source) => {
    if (!source) {
      setMediaRead(null);
      return;
    }
    let live = true;
    void source.read(source.approval).then(
      (read) => {
        if (live) setMediaRead(read);
      },
      () => {
        if (live) setMediaRead(null);
      },
    );
    return () => {
      live = false;
    };
  });
  const mediaOffer = () => mediaRead()?.media ?? null;
  const hold = createAnswerHold(() => (mediaOffer() ? props.onHold : undefined));
  const creditsHold = () => {
    const hold = mediaRead()?.hold;
    const controls = props.media?.hold;
    return hold && controls ? { hold, controls } : null;
  };
  const genericCard = () => mediaRead() !== undefined && !mediaOffer() && !creditsHold();
  const setMediaDefault = () => {
    const save = props.media?.setDefault;
    const kind = mediaOffer()?.kind;
    if (!save || !kind) return undefined;
    return (model: string | null) => save(kind, model);
  };
  const allowForRequest = () =>
    props.onAllowForRequest && approvalToolKey(props.approval) ? props.onAllowForRequest : null;
  const standingApproval = () => Boolean(props.onAlwaysAllow) && !cut() && !skillEdits();
  const standingScope = () =>
    standingApproval() && props.agentName ? t("prompt.approval.alwaysAllowScope", { name: props.agentName }) : null;
  const submit = async (decision: "accept" | "decline", choice?: MediaApprovalChoice | "request") => {
    if (submitting()) return;
    setSubmitting(true);
    setAccepting(decision === "accept");
    hold.begin();
    const allowMedia = props.media?.allow;
    const allowRequest = allowForRequest();
    try {
      const completed = await (decision === "decline"
        ? props.onReject()
        : choice === "request" && allowRequest
          ? allowRequest()
          : choice && choice !== "request" && allowMedia
            ? allowMedia(props.approval, choice)
            : props.onApprove());
      if (completed) {
        hold.answered(decision === "accept" ? "accepted" : "declined");
        return;
      }
      setSubmitting(false);
      hold.release();
    } catch (error) {
      toast.error(errorMessage(error, t("prompt.approval.answerFailed")), {
        report: { operation: "turn", source: "system", cause_code: classifyFailure(error) },
      });
      setSubmitting(false);
      hold.release();
    }
  };
  const alwaysAllow = async () => {
    const grant = props.onAlwaysAllow;
    if (!grant || submitting()) return;
    setConfirmingAlways(false);
    setSubmitting(true);
    try {
      const completed = await grant();
      if (!completed) setSubmitting(false);
    } catch (error) {
      toast.error(errorMessage(error, t("prompt.approval.grantFailed")), {
        report: { operation: "turn", source: "system", cause_code: classifyFailure(error) },
      });
      setSubmitting(false);
    }
  };

  return (
    <Show
      when={report()}
      fallback={
        <>
          <Show when={creditsHold()}>
            {(credits) => (
              <CreditsHoldCard
                approval={props.approval}
                hold={credits().hold}
                controls={credits().controls}
                onHold={props.onHold}
              />
            )}
          </Show>
          <Show when={mediaOffer()}>
            {(offer) => {
              const card = (step: () => AnswerStep) => {
                const answered = () => <MediaAnswerCard offer={offer()} accepted={step() === "accepted"} />;
                return (
                  <Show when={step() === "pending"} fallback={answered()}>
                    <MediaApprovalCard
                      offer={offer()}
                      agentName={props.agentName}
                      submitting={submitting()}
                      onDeny={() => void submit("decline")}
                      onAllow={(choice) => void submit("accept", choice)}
                      onSetDefault={setMediaDefault()}
                      progress={props.mediaProgress}
                    />
                  </Show>
                );
              };
              return (
                <ResultWave step={hold.step()} transition={answerTransition} render={card} onSettle={hold.settle} />
              );
            }}
          </Show>
          <Show when={genericCard()}>
            <UiBlockCard
              class="approval-card"
              status="pending"
              title={cardTitle()}
              subtitle={cardSubtitle()}
              busy={submitting()}
              waiting
              actions={
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    disabled={submitting()}
                    data-cuelume-tap="close"
                    data-cuelume-emphasis="normal"
                    onClick={() => void submit("decline")}
                  >
                    {denyLabel()}
                  </Button>
                  <Show when={standingApproval()}>
                    <Button
                      ref={alwaysAllowButton}
                      variant="ghost"
                      size="sm"
                      type="button"
                      disabled={submitting()}
                      onClick={() => setConfirmingAlways(true)}
                    >
                      {t("prompt.approval.alwaysAllow")}
                    </Button>
                  </Show>
                  <Show when={allowForRequest() && !cut()}>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      disabled={submitting()}
                      onClick={() => void submit("accept", "request")}
                    >
                      {t("prompt.approval.allowForRequest")}
                    </Button>
                  </Show>
                  <Show when={wholeRead() === "failed"}>
                    <RetryWholeButton disabled={submitting()} onRetry={retryWhole} />
                  </Show>
                  <Show when={!cut()}>
                    <Button
                      variant="default"
                      size="sm"
                      type="button"
                      disabled={submitting()}
                      onClick={() => void submit("accept")}
                    >
                      {allowLabel()}
                    </Button>
                  </Show>
                </>
              }
            >
              <Show when={workflow()} fallback={<ApprovalRequestDetails approval={props.approval} tool={appTool()} />}>
                {(change) => <WorkflowChangeList changes={change().changes} />}
              </Show>
              <Show when={cut()}>
                <CutApprovalNote read={wholeRead()} />
              </Show>
              <Show when={standingScope()}>{(scope) => <ApprovalScopeNote text={scope()} />}</Show>
            </UiBlockCard>
            <StandingApprovalConfirmation
              open={confirmingAlways()}
              agentName={props.agentName}
              onCancel={() => setConfirmingAlways(false)}
              onConfirm={() => void alwaysAllow()}
              restoreFocusTarget={alwaysAllowButton}
            />
          </Show>
        </>
      }
    >
      {(offer) => (
        <FeedbackOffer
          report={offer()}
          cut={cut()}
          wholeRead={wholeRead()}
          onRetryWhole={retryWhole}
          submitting={submitting()}
          sending={(submitting() && accepting()) || props.sending === true}
          onSend={() => void submit("accept")}
          onDismiss={() => void submit("decline")}
        />
      )}
    </Show>
  );
}

const CUT_NOTE = {
  loading: "prompt.approval.loadingWhole",
  failed: "prompt.approval.wholeFailed",
  unsupported: "prompt.approval.cut",
} as const satisfies Record<WholeApprovalRead, AppTextKey>;

function CutApprovalNote(props: { read: WholeApprovalRead | undefined }) {
  const { t } = useText();
  return (
    <p class="approval-cut-note" role="status">
      {t(props.read ? CUT_NOTE[props.read] : "prompt.approval.wholeInChat")}
    </p>
  );
}

function RetryWholeButton(props: { disabled: boolean; onRetry: () => void }) {
  const { t } = useText();
  return (
    <Button size="sm" type="button" disabled={props.disabled} onClick={() => props.onRetry()}>
      {t("common.tryAgain")}
    </Button>
  );
}

function FeedbackOffer(props: {
  report: FeedbackApproval;
  cut: boolean;
  wholeRead: WholeApprovalRead | undefined;
  onRetryWhole: () => void;
  submitting: boolean;
  sending: boolean;
  onSend: () => void;
  onDismiss: () => void;
}) {
  const { t, sourceText } = useText();
  const idea = () => props.report.kind === "idea";
  const busy = () => props.submitting || props.sending;
  const text = () =>
    props.report.text
      .split("\n\n")
      .map((part) => sourceText(part))
      .join("\n\n");
  return (
    <UiBlockCard
      class="approval-card feedback-offer"
      status="pending"
      waiting
      busy={busy()}
      title={t(idea() ? "prompt.approval.report.ideaHeadline" : "prompt.approval.report.bugHeadline")}
      actions={
        <>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={busy()}
            data-cuelume-tap="close"
            data-cuelume-emphasis="normal"
            onClick={() => props.onDismiss()}
          >
            {t("prompt.approval.report.dontSend")}
          </Button>
          <Show when={props.wholeRead === "failed"}>
            <RetryWholeButton disabled={busy()} onRetry={props.onRetryWhole} />
          </Show>
          <Show when={!props.cut && !props.report.phone}>
            <Button variant="default" size="sm" type="button" disabled={busy()} onClick={() => props.onSend()}>
              {t("prompt.approval.report.send")}
            </Button>
          </Show>
        </>
      }
    >
      <blockquote class="feedback-offer-quote">
        <strong>{props.report.title}</strong>
        <Show when={text()}>{(body) => <p>{body()}</p>}</Show>
      </blockquote>
      <Show when={props.cut}>
        <CutApprovalNote read={props.wholeRead} />
      </Show>
      <Show when={props.report.phone}>
        <p class="approval-cut-note">{t("prompt.approval.report.phoneOnly")}</p>
      </Show>
    </UiBlockCard>
  );
}

interface BrowserTakeoverCardProps {
  request?: BrowserTakeoverRequest | undefined;
  agentName: string;
  tab: BrowserTab | undefined;
  preview: BrowserPreview | null;
  previewStatus: "idle" | "loading" | "ready" | "failed";
  decision?: "complete" | "cancel" | null;
  onOpen?: (() => void) | undefined;
  onReload?: (() => void) | undefined;
  onComplete?: (() => Promise<boolean>) | undefined;
  onCancel: () => Promise<boolean>;
  onSignInLocally?: (() => void) | undefined;
  signInBlocked?: { server: string; signingIn: boolean; site?: string | undefined } | undefined;
  signInOnDesktop?: boolean | undefined;
  browserSecret?: {
    loadPreview?: (tabId: string) => Promise<BrowserPreview>;
    vault?: AgentDockSecretVault | undefined;
    onRespond: (input: LocalBrowserSecretResponse) => Promise<void>;
  };
}

export function BrowserTakeoverCard(props: BrowserTakeoverCardProps) {
  const secretRequest = () =>
    props.request?.secret && !props.request.secret.requiresReload && props.browserSecret ? props.request : undefined;
  return (
    <Show when={secretRequest()} fallback={<BrowserManualTakeoverCard {...props} />}>
      {(request) => {
        const actions = props.browserSecret;
        if (!actions) return null;
        return (
          <BrowserSecretCard
            request={request()}
            onOpen={props.onOpen}
            loadPreview={actions.loadPreview}
            vault={actions.vault}
            onRespond={actions.onRespond}
          />
        );
      }}
    </Show>
  );
}

function BrowserManualTakeoverCard(props: BrowserTakeoverCardProps) {
  const { t } = useText();
  const [submitting, setSubmitting] = createSignal<"complete" | "cancel" | null>(null);
  const [openedRequest, setOpenedRequest] = createSignal<BrowserTakeoverRequest>();
  const opened = () => {
    const done = openedRequest();
    const request = props.request;
    return (
      done !== undefined &&
      request !== undefined &&
      done.requestId === request.requestId &&
      done.agentId === request.agentId &&
      done.threadId === request.threadId
    );
  };
  const openPage = () => {
    setOpenedRequest(props.request);
    props.onOpen?.();
  };
  const pageDetails = createMemo(() => browserPageDetails(props.tab, t));
  const pageStopped = () => props.tab?.pageStopped === true && !props.decision;
  const completed = () => props.decision === "complete";
  const cancelled = () => props.decision === "cancel";
  const title = () => {
    const host = pageDetails().host;
    const blocked = props.signInBlocked;
    if (!blocked) return t("prompt.browser.title.pending", { host });
    if (completed()) return t("browser.signIn.sent", { site: blocked.site ?? host, server: blocked.server });
    return t("prompt.browser.signInBlocked.title", { host, server: blocked.server });
  };
  const body = () => {
    const blocked = props.signInBlocked;
    if (completed()) return t("prompt.browser.continuing", { name: props.agentName });
    if (cancelled()) return t(blocked ? "prompt.browser.signInBlocked.cancelledBody" : "prompt.browser.cancelledBody");
    if (blocked)
      return t("prompt.browser.signInBlocked.body", {
        host: blocked.site ?? pageDetails().host,
        server: blocked.server,
        name: props.agentName,
      });
    return props.signInOnDesktop
      ? t("prompt.browser.signInBlocked.desktopBody", { host: pageDetails().host, name: props.agentName })
      : t("prompt.browser.pendingBody", { name: props.agentName });
  };
  const pageHost = () => {
    const blocked = props.signInBlocked;
    return blocked
      ? t("prompt.browser.signInBlocked.page", { host: pageDetails().host, server: blocked.server })
      : pageDetails().host;
  };
  const submit = async (decision: "complete" | "cancel") => {
    const respond = decision === "complete" ? props.onComplete : props.onCancel;
    if (submitting() || props.decision || !respond) return;
    setSubmitting(decision);
    const completed = await respond();
    if (!completed) setSubmitting(null);
  };
  const openIsNext = () => props.onOpen !== undefined && !opened();
  const openButton = (variant: "default" | "ghost") => (
    <Show when={props.onOpen}>
      <Button variant={variant} size="sm" type="button" disabled={Boolean(submitting())} onClick={openPage}>
        <Maximize2 data-icon="inline-start" aria-hidden="true" />
        {t("common.open")}
      </Button>
    </Show>
  );
  const completeButton = (variant: "default" | "ghost") => (
    <Show when={props.onComplete}>
      <Button
        variant={variant}
        size="sm"
        type="button"
        disabled={Boolean(submitting())}
        onClick={() => void submit("complete")}
      >
        {t("prompt.browser.done")}
      </Button>
    </Show>
  );

  return (
    <UiBlockCard
      class="browser-takeover-card"
      status={completed() ? "answered" : cancelled() ? "closed" : "pending"}
      outcome={completed() ? t("common.done") : cancelled() ? t("prompt.browser.cancelled") : undefined}
      title={title()}
      subtitle={body()}
      busy={Boolean(submitting())}
      waiting
      actions={
        <>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={Boolean(submitting())}
            data-cuelume-tap="close"
            onClick={() => void submit("cancel")}
          >
            {t("common.cancel")}
          </Button>
          <Show
            when={props.signInBlocked && props.onSignInLocally}
            fallback={
              <>
                <Show when={props.onSignInLocally}>
                  {(signIn) => (
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      disabled={Boolean(submitting())}
                      onClick={() => signIn()()}
                    >
                      {t("browser.signIn.local")}
                    </Button>
                  )}
                </Show>
                <Show when={pageStopped() && props.onReload}>
                  {(reload) => (
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      disabled={Boolean(submitting())}
                      onClick={() => reload()()}
                    >
                      {t("browser.reload")}
                    </Button>
                  )}
                </Show>
                <Show when={openIsNext()} fallback={openButton("ghost")}>
                  {completeButton("ghost")}
                </Show>
                <Show when={openIsNext()} fallback={completeButton("default")}>
                  {openButton("default")}
                </Show>
              </>
            }
          >
            {(signIn) => (
              <Button
                variant="default"
                size="sm"
                type="button"
                loading={props.signInBlocked?.signingIn}
                loadingLabel={t("prompt.browser.signInBlocked.waitingButton")}
                disabled={Boolean(submitting()) || props.signInBlocked?.signingIn}
                onClick={() => signIn()()}
              >
                <LogIn data-icon="inline-start" aria-hidden="true" />
                {t("browser.signIn.local")}
              </Button>
            )}
          </Show>
        </>
      }
    >
      <Show when={props.request?.secret?.requiresReload}>
        <p>{t("prompt.browser.reload")}</p>
      </Show>
      <Show when={pageStopped()}>
        <p role="alert">{t("prompt.browser.pageStopped")}</p>
      </Show>
      <Show when={props.previewStatus !== "failed"}>
        <figure class="browser-takeover-preview ui-block-wide">
          <figcaption class="browser-takeover-preview-bar">
            <span title={pageDetails().title}>{pageDetails().title}</span>
            <small title={pageHost()}>{pageHost()}</small>
          </figcaption>
          <Show
            when={props.onOpen}
            fallback={
              <div class="browser-takeover-preview-viewport">
                <BrowserTakeoverPreview
                  preview={props.preview}
                  previewStatus={props.previewStatus}
                  page={pageDetails()}
                />
              </div>
            }
          >
            <Button
              variant="ghost"
              type="button"
              class="browser-takeover-preview-viewport browser-takeover-preview-open"
              aria-label={t("prompt.browser.openPage", { title: pageDetails().title })}
              onClick={openPage}
            >
              <BrowserTakeoverPreview
                preview={props.preview}
                previewStatus={props.previewStatus}
                page={pageDetails()}
              />
              <span class="browser-takeover-preview-open-label" aria-hidden="true">
                <Maximize2 />
                {t("common.open")}
              </span>
            </Button>
          </Show>
        </figure>
      </Show>
    </UiBlockCard>
  );
}

function browserPageDetails(tab: BrowserTab | undefined, t: TextValue["t"]): { title: string; host: string } {
  const title = tab?.title.trim() || t("prompt.browser.pageFallback");
  if (!tab?.url) return { title, host: t("prompt.browser.hostFallback") };
  try {
    return { title, host: new URL(tab.url).hostname || t("prompt.browser.hostFallback") };
  } catch {
    return { title, host: tab.url };
  }
}

const APPROVAL_TITLE = {
  command: "prompt.approval.title.command",
  "file-change": "prompt.approval.title.fileChange",
  permissions: "prompt.approval.title.permissions",
} as const satisfies Record<AgentApproval["kind"], AppTextKey>;

const APPROVAL_QUESTION = {
  command: "prompt.approval.ask.command",
  "file-change": "prompt.approval.ask.fileChange",
  permissions: "prompt.approval.ask.permissions",
} as const satisfies Record<AgentApproval["kind"], string>;

function ApprovalRequestDetails(props: { approval: AgentApproval; tool: AppToolCall | null }) {
  const { t } = useText();
  const fields = createMemo(() => (props.tool ? appToolInputFields(props.approval.command) : null));
  const permissions = createMemo(() => {
    const asked = props.approval.kind === "permissions" ? props.approval.permissions : null;
    if (!asked) return [];
    return [
      ...(asked.network ? [t("prompt.approval.network")] : []),
      ...asked.fileSystem.read.map((path) => t("prompt.approval.read", { path })),
      ...asked.fileSystem.write.map((path) => t("prompt.approval.write", { path })),
    ].map((value) => ({ value }));
  });
  const command = () => (fields() ? undefined : (props.approval.command ?? undefined));
  return (
    <>
      <Show when={props.tool || command()}>
        <ApprovalDetails
          label={t(props.tool ? "prompt.approval.appTool.input" : "prompt.approval.title.command")}
          heading={props.tool?.tool}
          rows={fields() ?? (props.approval.cwd ? [{ value: props.approval.cwd }] : [])}
          code={command()}
        />
      </Show>
      <Show when={props.approval.kind === "file-change"}>
        <ApprovalDetails
          label={t("prompt.approval.files")}
          rows={[
            {
              name: t("prompt.approval.files"),
              value: props.approval.grantRoot ?? t("prompt.approval.agentWorkspace"),
            },
          ]}
        />
      </Show>
      <Show when={permissions().length > 0}>
        <ApprovalDetails label={t("prompt.approval.permissions")} rows={permissions()} />
      </Show>
    </>
  );
}

export function BrowserLocationCard(props: {
  request: BrowserPermissionRequest;
  pending: boolean;
  onAnswer: (allow: boolean, always: boolean) => void;
}) {
  const { t } = useText();
  return (
    <UiBlockCard
      class="approval-card"
      status="pending"
      title={t("browser.location.title", { site: browserPermissionSite(props.request.origin) })}
      subtitle={t("browser.location.description")}
      busy={props.pending}
      waiting
      actions={
        <>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={props.pending}
            onClick={() => props.onAnswer(false, false)}
          >
            {t("browser.location.block")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={props.pending}
            onClick={() => props.onAnswer(true, true)}
          >
            {t("browser.location.allowAlways")}
          </Button>
          <Button
            variant="default"
            size="sm"
            type="button"
            disabled={props.pending}
            onClick={() => props.onAnswer(true, false)}
          >
            {t("browser.location.allow")}
          </Button>
        </>
      }
    />
  );
}

export function BrowserTakeoverInTaskCard(props: { task: string; onOpen: () => void }) {
  const { t } = useText();
  return (
    <UiBlockCard
      class="approval-card"
      status="pending"
      title={t("prompt.browser.inTask.title", { task: props.task })}
      waiting
      actions={
        <Button variant="default" size="sm" type="button" onClick={() => props.onOpen()}>
          {t("prompt.browser.inTask.open")}
        </Button>
      }
    />
  );
}

function MediaAnswerCard(props: { offer: MediaApprovalOffer; accepted: boolean }) {
  const { t } = useText();
  const title = () =>
    props.offer.kind === "image" ? t("prompt.mediaApproval.imageTitle") : t("prompt.mediaApproval.videoTitle");
  return (
    <UiBlockCard
      class="approval-card"
      status={props.accepted ? "answered" : "closed"}
      outcome={props.accepted ? t("prompt.mediaApproval.allowed") : t("prompt.mediaApproval.denied")}
      title={title()}
      subtitle={props.offer.prompt}
    />
  );
}
