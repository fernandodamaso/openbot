import { type ConversationMessage, canPreviewAttachment, LOCAL_SERVER_ID } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import { classifyFailure } from "@openbot/telemetry";
import { Input } from "@openbot/ui";
import type { AgentMessage } from "@openbot/ui/data";
import { ChatSearch } from "@openbot/ui/features/conversation/ChatSearch";
import { contextUsageView } from "@openbot/ui/features/conversation/ContextUsage";
import { AgentThreadView } from "@openbot/ui/features/conversation/threads/AgentThreadView";
import type { AgentThreadBranchSource } from "@openbot/ui/features/conversation/threads/BranchDivider";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, Show, untrack } from "solid-js";
import { useShowAcpNotes } from "../../acp-notes-preference";
import { actionToast } from "../../action-toast";
import { useShowAgentSteps } from "../../agent-steps-preference";
import { threadAwaitingReplies } from "../../awaiting-replies";
import { useChatBubbleStyle } from "../../chat-bubble-style-preference";
import { useCompactMessageActions } from "../../compact-message-actions-preference";
import { usePlatform } from "../../platform";
import { deviceQuoteShortcut, deviceSendShortcut } from "../../send-shortcut-preference";
import { remoteAgentError } from "../agents/agent-error-text";
import { useRemoteChatContent } from "../servers/remote-chat-content";
import { createAnsweredPrompt } from "./answered-prompt";
import { useThreadVisualReplyCard } from "./ChatVisualReply";
import { ConversationBrowserLocation } from "./ConversationBrowserLocation";
import { ConversationBrowserTakeover } from "./ConversationBrowserTakeover";
import { ConversationQuestionPrompt } from "./ConversationQuestionPrompt";
import { answerShownApproval, useCardPaymentApproval } from "./card-payment-approval";
import { chatSearchOpensMessage } from "./chat-search";
import { shownVisualReply } from "./chat-visual-url";
import { latestVisibleAgentMessageId } from "./conversation-read-state";
import { conversationRuntime } from "./conversation-runtime";
import { useConversationViewScope } from "./conversation-scope";
import type { ConversationThreads } from "./conversation-types";
import { useThreadDashboardPageCard } from "./DashboardPageChatCard";
import { useThreadMarketplaceSuggestionCard } from "./MarketplaceSuggestionChatCard";
import { useThreadMcpSignInCard } from "./McpSignInChatCard";
import { useMessageBackdropAction } from "./message-backdrop";
import { useThreadNearPaymentCard } from "./NearPaymentThreadCard";
import { classicThreadRows, naturalThreadRows, questionContextRows } from "./narration-rows";
import { nearWalletApi, useNearPaymentApproval } from "./near-payment-approval";
import { ownChatColor } from "./own-chat-color";
import { createPlacedPages } from "./placed-pages";
import { createProjectedAgentMessages } from "./projected-agent-messages";
import { useThreadWebhookRoutineCard } from "./RoutineWebhookChatCard";
import { threadReadingPlaces } from "./reading-places";
import { useThreadSettingLinkCard } from "./SettingLinkChatCard";
import { composerUploadFiles } from "./stores/attachment-upload-store";
import { withQuestionContext } from "./stores/scroll-store";
import { createThreadQuestionCard } from "./ThreadQuestionCard";
import { linesUntilTrace, type TurnStepLines } from "./turn-step-lines";
import { createTurnAnswers, createTurnSteps, sameList } from "./turn-steps";
import { createTurnStreamHold } from "./turn-stream-hold";
import { useTurnTrace } from "./turn-trace";
import { useThreadUsageReadingCard } from "./UsageReadingChatCard";

const EMPTY_CONVERSATION_MESSAGES: readonly ConversationMessage[] = [];
const OPEN_THREAD_RETAINED_MESSAGES = 150;
const BOTTOM_TRIM_DISTANCE_PX = 48;
const BOTTOM_TRIM_SETTLE_MS = 400;

function sameStepLines(left: TurnStepLines | undefined, right: TurnStepLines | undefined): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

function oldestVisibleMessageId(scroller: HTMLElement): string | undefined {
  const keepFrom = scroller.getBoundingClientRect().top - scroller.clientHeight;
  for (const node of scroller.querySelectorAll<HTMLElement>("[data-chat-search-message]")) {
    if (node.getBoundingClientRect().bottom > keepFrom) return node.dataset.chatSearchMessage;
  }
  return undefined;
}

export function ConversationThread() {
  const {
    props,
    openExternalMessageUrl,
    openFileFromThread,
    previewAttachment,
    attachmentAction,
    attachmentDownloads,
    imageCopies,
    openThreadFile,
    browserTakeoverResolution,
    locationAsked,
    installedSkills,
    installedSkillsLoadFailed,
    mcpServers,
    taggableBrowserTabs,
    taggableThreads,
    openTaggedReference,
    threadComposer,
    threadUploads,
    threadUploadFailed,
    removeUpload,
    retryUpload,
    threadQueue,
    threadFocusRequest,
    requestThreadFocus,
    messagePins,
    threadVoice,
    threadVoiceCall,
    sideQuestionAvailable,
    openSideQuestion,
    openFileExternally,
    revealFileExternally,
    threadSearch,
    threadSearchOpen,
    threadSearchQuery,
    threadSearchMatches,
    activeThreadSearchIndex,
    setThreadSearchQuery,
    setThreadScrollElement,
    threadSearchReveal,
    copyMessage,
    copiedMessageId,
    branchThread,
    shownSubagentId,
    toggleSubagentPanel,
    channel,
    canTeachBrowserTask,
    openBrowserTeach,
    typedPromptAnswersOf,
  } = useConversationViewScope();
  const remoteChatContent = useRemoteChatContent();
  const backdropAction = useMessageBackdropAction(conversationRuntime(props));
  const threadBackgroundWorkSince = (taskId: string | undefined) =>
    taskId === undefined ? undefined : props.backgroundWorkSince?.(taskId);
  const { t, errorMessage } = useText();
  const { card: nearPaymentCard } = useNearPaymentApproval(() => nearWalletApi(props.server, props.runtime));
  const { card: cardPaymentCard } = useCardPaymentApproval(
    () => props.server,
    () => props.runtime,
  );
  const readingPlaces = createMemo(() => threadReadingPlaces(props.server?.id ?? LOCAL_SERVER_ID));
  const [picker, setPicker] = createSignal<HTMLInputElement>();
  const [threadScroller, setThreadScroller] = createSignal<HTMLElement | undefined>(undefined);
  const failureToast = (fallback: AppTextKey) => ({
    onError: (error: unknown) => {
      actionToast.error(errorMessage(error, t(fallback)), {
        report: { operation: "turn", source: "action", cause_code: classifyFailure(error) },
      });
    },
  });
  const fromThread = (open: () => void) => openFileFromThread(props.threads?.open?.id, open);
  const takeoverShown = () => props.browserTakeover !== undefined || browserTakeoverResolution() !== null;
  const visibleMessages = createMemo(
    () => {
      const list = props.threads?.conversation?.messages;
      if (!list || list.length === 0) return EMPTY_CONVERSATION_MESSAGES;
      let hasUnresolvedPrompt = false;
      for (const message of list) {
        if (message.questionPrompt?.resolution === null) {
          hasUnresolvedPrompt = true;
          break;
        }
      }
      return hasUnresolvedPrompt ? list.filter((message) => message.questionPrompt?.resolution !== null) : list.slice();
    },
    { equals: sameList },
  );
  const messages = createProjectedAgentMessages(visibleMessages, () => props.agent?.id);
  const answeredPrompt = createAnsweredPrompt({
    prompt: () => props.prompt,
    messages,
    chat: () => `${props.server?.id ?? "local"}:${props.threads?.open?.id ?? ""}`,
    turnRuns: (turnId) => props.threads?.open?.activeTurnId === turnId,
  });
  const questionShown = () => props.prompt !== undefined || answeredPrompt.answeredHere() !== undefined;
  const hasAttention = createMemo(() => takeoverShown() || locationAsked() || questionShown());
  const streamHeld = createTurnStreamHold(() => props.threads?.open?.activeTurnId);
  const showAcpNotes = useShowAcpNotes();
  const threadProvider = () => props.threads?.open?.model?.provider ?? props.agent?.provider;
  const answerTexts = createTurnAnswers(messages);
  const shownMessages = createMemo(
    () =>
      withQuestionContext(
        props.responseStyle === "natural"
          ? naturalThreadRows(messages(), threadProvider(), streamHeld, showAcpNotes(), false, answerTexts)
          : classicThreadRows(messages(), threadProvider(), false, answerTexts),
        messages(),
        answeredPrompt.untilRecorded()?.turnId,
        (thinking) => questionContextRows(thinking, threadProvider()),
      ),
    { equals: sameList },
  );
  const placedPages = createPlacedPages(
    shownMessages,
    untrack(() => conversationRuntime(props).visualPage),
  );
  const stepLines = createMemo(
    () => linesUntilTrace(props.turnStepLines, messages(), props.threads?.open?.activeTurnId),
    { equals: sameStepLines },
  );
  const turnSteps = createTurnSteps({
    messages,
    lines: stepLines,
    pagePlaced: (messageId) => placedPages().replyByPage.has(messageId),
    drawnAsPage: (message) => shownVisualReply(message, conversationRuntime(props).visualPage) !== null,
    activeTurnId: () => props.threads?.open?.activeTurnId,
    shownRows: shownMessages,
  });
  const turnTrace = useTurnTrace({
    turnSteps,
    agentName: () => props.agent?.name,
    agents: () => props.agents,
  });
  const showAgentSteps = useShowAgentSteps();
  const compactMessageActions = useCompactMessageActions();
  const bubbleStyle = useChatBubbleStyle();
  const { appFocused } = usePlatform();
  const latestVisibleMessageId = createMemo(() => (appFocused() ? latestVisibleAgentMessageId(messages()) : null));
  createEffect(
    () => ({
      taskId: props.threads?.open?.id,
      messageId: latestVisibleMessageId(),
      read: props.threads?.onRead,
    }),
    ({ taskId, messageId, read }) => {
      if (taskId && messageId && read) read(messageId);
    },
  );
  const canTrimOlderThread = createMemo(() => {
    const threads = props.threads;
    const task = threads?.open;
    const count = threads?.conversation?.messages.length ?? 0;
    return (
      task !== null &&
      task !== undefined &&
      threads?.onTrimOlderMessages !== undefined &&
      count > OPEN_THREAD_RETAINED_MESSAGES &&
      !threadSearchOpen() &&
      !task.activeTurnId &&
      !threads?.olderMessages?.loading &&
      !threads?.newerMessages
    );
  });
  createEffect(
    () => ({
      scroller: threadScroller(),
      trim: props.threads?.onTrimOlderMessages,
      trimmable: canTrimOlderThread(),
    }),
    ({ scroller, trim, trimmable }) => {
      if (!scroller || !trim || !trimmable) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const clearTimer = () => {
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
      };
      const checkBottom = () => {
        const below = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
        if (below > BOTTOM_TRIM_DISTANCE_PX) {
          clearTimer();
          return;
        }
        if (timer !== undefined) return;
        timer = setTimeout(() => {
          timer = undefined;
          if (!scroller.isConnected) return;
          if (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > BOTTOM_TRIM_DISTANCE_PX) return;
          trim(oldestVisibleMessageId(scroller));
        }, BOTTOM_TRIM_SETTLE_MS);
      };
      checkBottom();
      scroller.addEventListener("scroll", checkBottom, { passive: true });
      return () => {
        clearTimer();
        scroller.removeEventListener("scroll", checkBottom);
      };
    },
  );
  const awaiting = createMemo(() =>
    threadAwaitingReplies(props.threads?.open, props.namedAgents ?? props.agents, props.agentWaits, props.queue),
  );
  const view = () => {
    const agent = props.agent;
    const threads = props.threads;
    return agent && threads ? { agent, threads } : undefined;
  };
  const draft = () => {
    const key = threadComposer.openDraftKey();
    return key ? threadComposer.draft(key) : undefined;
  };
  const rowImages = () => {
    const key = threadComposer.openDraftKey();
    return key ? threadComposer.rowImages(key) : [];
  };
  const openPicker = () => {
    const input = picker();
    if (!input) return;
    input.value = "";
    input.click();
  };
  const attachPickedFiles = (files: File[]) => {
    if (!files.length) return;
    if (props.runtime?.importFiles) {
      void props.runtime.importFiles(files);
      return;
    }
    const end = (draft()?.text ?? "").length;
    void threadComposer.pasteFiles(files, { start: end, end });
  };
  const askSideQuestion = () => {
    if (!sideQuestionAvailable()) return undefined;
    return () => {
      const current = draft();
      const text = current?.attachments.length === 0 ? current.text : "";
      if (text) threadComposer.setText(threadComposer.openDraftKey(), "");
      openSideQuestion(text);
    };
  };
  const teachTask = (threads: ConversationThreads) => {
    const threadId = threads.open?.id;
    if (channel || !threadId || !canTeachBrowserTask()) return undefined;
    return () => void openBrowserTeach(threadId);
  };
  const shownAt = untrack(threadFocusRequest);
  const focusRequest = () => {
    const request = threadFocusRequest();
    return request > shownAt ? request : undefined;
  };
  const branch = (threads: ConversationThreads) => {
    const taskId = threads.open?.id;
    if (!threads.onBranch || !taskId) return undefined;
    return (messageId: string) => void branchThread(taskId, messageId);
  };
  const threadPins = (taskId: string | undefined) => {
    if (!messagePins.available() || !taskId) return undefined;
    return {
      isPinned: (messageId: string) => messagePins.isPinned(taskId, messageId),
      onToggle: (messageId: string, pinned: boolean) => messagePins.set(taskId, messageId, pinned),
    };
  };
  const deleteMessage = (threads: ConversationThreads) => {
    const remove = threads.onDeleteMessage;
    const taskId = threads.open?.id;
    if (!remove || !taskId) return undefined;
    return (messageId: string) => remove(taskId, messageId);
  };
  const reply = (threads: ConversationThreads) => {
    if (!threads.acceptsReplies || !threads.open) return undefined;
    return (message: AgentMessage) => threadComposer.setReply(threadComposer.openDraftKey(), message.id);
  };
  const replyTo = createMemo(() => {
    const id = props.threads?.acceptsReplies ? draft()?.replyToMessageId : null;
    return id ? messages().find((message) => message.id === id) : undefined;
  });
  const selectionActions = (threads: ConversationThreads) => ({
    onSend: (messageId: string, body: string) => threads.onSend(body, [], threads.acceptsReplies ? messageId : null),
    quoteShortcut: deviceQuoteShortcut(props.platform),
  });
  const branchSource = (threads: ConversationThreads, agentName: string): AgentThreadBranchSource | undefined => {
    const source = threads.open ? threads.branchSource(threads.open) : undefined;
    if (!source) return undefined;
    return {
      throughMessageId: source.throughMessageId,
      label: source.deleted ? null : (source.title ?? agentName),
      onOpen: source.onOpen,
    };
  };
  const focusMessage = (threads: ConversationThreads) => {
    const focus = threads.focusMessage;
    return focus && focus.taskId === threads.open?.id ? focus : undefined;
  };
  const mcpSignInCard = useThreadMcpSignInCard(
    (body) => props.threads?.onSend(body, [], null) ?? Promise.resolve(false),
  );
  const marketplaceCard = useThreadMarketplaceSuggestionCard();
  const settingLinkCard = useThreadSettingLinkCard();
  const usageReadingCard = useThreadUsageReadingCard();
  const dashboardPageCard = useThreadDashboardPageCard();
  const { webhookRoutineCard, threadMarkerActions } = useThreadWebhookRoutineCard(messages);
  const paymentRecordCard = useThreadNearPaymentCard();
  const visualReplyCard = useThreadVisualReplyCard(
    threadComposer.openDraftKey,
    requestThreadFocus,
    () => props.threads?.open?.id,
  );
  const questionCard = createThreadQuestionCard({
    agents: () => props.agents,
    threads: () => props.threads,
    onSelectAgent: (agentId) => props.onSelectAgent(agentId),
    onOpenLink: (url) => void openExternalMessageUrl(url, { fromThread: true }),
    typedAnswers: typedPromptAnswersOf,
  });
  const attention = () => {
    if (!hasAttention()) return undefined;
    return (
      <>
        <ConversationQuestionPrompt
          answered={answeredPrompt}
          onAnswer={(answers, options) =>
            props.onAnswerPrompt(answers, options ?? failureToast("uiBlock.error.answerFailed"))
          }
        />
        <ConversationBrowserTakeover />
        <ConversationBrowserLocation />
      </>
    );
  };
  return (
    <Show when={view()}>
      {(current) => (
        <>
          <Show when={current().threads.acceptsFiles}>
            <Input
              ref={setPicker}
              type="file"
              multiple
              hidden
              tabindex={-1}
              data-openbot-attachment-picker={props.runtime ? undefined : "true"}
              onChange={(event) => {
                if (props.runtime) attachPickedFiles(Array.from(event.currentTarget.files ?? []));
              }}
            />
          </Show>
          <Show when={threadSearchOpen()}>
            <ChatSearch
              query={threadSearchQuery()}
              current={activeThreadSearchIndex()}
              total={threadSearchMatches().length}
              inputRef={threadSearch.setChatSearchInputElement}
              onQueryChange={setThreadSearchQuery}
              onPrevious={() => threadSearch.moveChatSearch(-1)}
              onNext={() => threadSearch.moveChatSearch(1)}
              onClose={threadSearch.closeChatSearch}
            />
          </Show>
          <AgentThreadView
            draftSaved
            readOnly={current().threads.readOnly}
            routineTasks={current().threads.tasks}
            loadThreadMessage={current().threads.loadThreadMessage}
            scrollRef={(element) => {
              setThreadScrollElement(element);
              setThreadScroller(element);
            }}
            readingPlaces={readingPlaces()}
            leaveLatestRequest={threadSearchReveal()}
            failureText={props.server && props.server.kind !== "local" ? remoteAgentError : undefined}
            showFullMessage={(message) =>
              threadSearchOpen() && chatSearchOpensMessage(message.body, threadSearchQuery())
            }
            task={current().threads.open ?? null}
            limit={current().threads.limit}
            agent={current().agent}
            agents={props.agents}
            namedAgents={props.namedAgents}
            canOpenAgent={props.canOpenAgent}
            messages={shownMessages()}
            placedPages={placedPages()}
            skills={installedSkills()}
            skillsLoadFailed={installedSkillsLoadFailed()}
            mcpServers={mcpServers()}
            browserTabs={taggableBrowserTabs()}
            threads={taggableThreads()}
            onOpenTag={openTaggedReference}
            draft={draft()?.text ?? ""}
            draftAttachments={draft()?.attachments}
            rowAttachments={rowImages()}
            pendingImages={threadComposer.pendingImages(threadComposer.openDraftKey())}
            uploads={composerUploadFiles(threadUploads(threadComposer.openDraftKey()))}
            uploadFailed={threadUploadFailed(threadComposer.openDraftKey())}
            onRemoveUpload={removeUpload}
            onRetryUpload={retryUpload}
            onRemoveAttachment={(attachment) =>
              threadComposer.removeAttachment(threadComposer.openDraftKey(), attachment.id)
            }
            onDraftChange={(text) => threadComposer.setText(threadComposer.openDraftKey(), text)}
            onPasteFiles={(files, selection, text) => threadComposer.pasteFiles(files, selection, undefined, text)}
            onOpenDraftAttachment={(attachment) =>
              fromThread(() =>
                canPreviewAttachment(attachment)
                  ? void previewAttachment(attachment)
                  : attachmentAction(attachment, "open"),
              )
            }
            onAttachFiles={current().threads.acceptsFiles ? openPicker : undefined}
            onTeach={teachTask(current().threads)}
            onSideQuestion={askSideQuestion()}
            voice={threadVoice(threadComposer.openDraftKey())}
            voiceCall={threadVoiceCall(current().threads.open?.id)}
            focusRequest={focusRequest()}
            onSend={(text) => {
              const key = threadComposer.openDraftKey();
              return key && threadQueue.editOf(current().threads.open?.id)
                ? threadComposer.afterUploads(key, () => threadQueue.save(key))
                : threadComposer.send(current().threads, text);
            }}
            onStop={() => current().threads.onStop()}
            onOpenLink={(url, options) => void openExternalMessageUrl(url, { ...options, fromThread: true })}
            mailLinks
            onOpenFile={(kind, agentId, path, asWritten, cutPath) =>
              fromThread(() => openThreadFile(kind, agentId, path, asWritten, cutPath))
            }
            onOpenFileExternally={openFileExternally}
            onRevealFileExternally={revealFileExternally}
            onSelectAgent={props.onSelectAgent}
            changeMarkerActions={threadMarkerActions}
            onPreview={(attachment) => fromThread(() => void previewAttachment(attachment))}
            onAttachmentAction={(attachment, action) => fromThread(() => attachmentAction(attachment, action))}
            mediaSource={props.runtime?.attachmentMedia}
            imageCopies={imageCopies()}
            downloads={attachmentDownloads}
            macWindowControls={props.platform === "darwin"}
            remoteContent={remoteChatContent.enabled(props.server?.id ?? LOCAL_SERVER_ID)}
            approval={current().threads.approval}
            media={props.mediaApproval}
            wholeApproval={props.wholeApproval}
            onRespondApproval={(decision) =>
              current().threads.onRespondApproval(decision, failureToast("prompt.approval.answerFailed"))
            }
            approvalCard={(approval) => {
              const accept = () =>
                answerShownApproval(approval, current().threads.approval, () =>
                  current().threads.onRespondApproval("accept", failureToast("prompt.approval.answerFailed")),
                );
              const decline = () =>
                current().threads.onRespondApproval("decline", failureToast("prompt.approval.answerFailed"));
              return nearPaymentCard(approval, accept, decline) ?? cardPaymentCard(approval, accept, decline);
            }}
            context={contextUsageView(current().threads.contextState)}
            onCompactContext={current().threads.onCompactContext}
            waitsForAnswer={questionShown() || props.browserTakeover !== undefined}
            locationAsked={locationAsked()}
            attention={attention()}
            messageCard={(message, quote) =>
              visualReplyCard(message, quote) ??
              mcpSignInCard(message) ??
              marketplaceCard(message) ??
              settingLinkCard(message) ??
              usageReadingCard(message) ??
              dashboardPageCard(message) ??
              webhookRoutineCard(message) ??
              paymentRecordCard(message) ??
              questionCard(message)
            }
            olderMessages={current().threads.olderMessages}
            newerMessages={current().threads.newerMessages}
            stepsAbove={turnSteps.stepsAbove}
            factsAbove={turnSteps.factsAbove}
            traceAbove={turnTrace}
            activeSteps={turnSteps.activeSteps()}
            latestStepInChat={turnSteps.latestStepInChat()}
            backgroundWorkSince={threadBackgroundWorkSince(current().threads.open?.id)}
            stepsOpenByDefault={showAgentSteps()}
            sendShortcut={deviceSendShortcut(props.platform)}
            onCopyMessage={(message) => void copyMessage(message)}
            copiedMessageId={copiedMessageId()}
            compactMessageActions={compactMessageActions()}
            bubbleStyle={bubbleStyle()}
            ownChatColor={ownChatColor(props)}
            responseStyle={props.responseStyle}
            onBranch={branch(current().threads)}
            onDeleteMessage={deleteMessage(current().threads)}
            messagePins={threadPins(current().threads.open?.id)}
            canDeleteMessage={props.canDeleteMessage}
            backdropAction={backdropAction}
            branchSource={branchSource(current().threads, current().agent.name)}
            focusMessage={focusMessage(current().threads)}
            onReply={reply(current().threads)}
            replyTo={replyTo()}
            onCancelReply={() => threadComposer.setReply(threadComposer.openDraftKey(), null)}
            queue={threadQueue.view(current().threads.open, threadComposer.openDraftKey())}
            awaiting={awaiting()}
            onOpenWaitingChannel={props.onOpenChannel}
            selectionActions={selectionActions(current().threads)}
            subagents={{ selectedId: shownSubagentId(), onOpen: toggleSubagentPanel }}
          />
        </>
      )}
    </Show>
  );
}
