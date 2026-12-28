import type { ChannelMessage, ChannelSummary } from "@openbot/contracts/ipc";
import { ArrowLeft } from "@openbot/ui";
import { AgentAvatar } from "@openbot/ui/features/agents/AgentAvatar";
import { ChannelActivityIndicator, type ChannelWorker } from "@openbot/ui/features/channels/ChannelActivityIndicator";
import { ChannelAvatar } from "@openbot/ui/features/channels/ChannelAvatar";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, For, onSettled, Show } from "solid-js";
import { avatarAgent, bubbleColors, composerAgents, lookProfile } from "./agent-look";
import { ChatComposer } from "./ChatComposer";
import { ChatMessageBody } from "./ChatMessageBody";
import { type BottomStick, stickToBottom } from "./stick-to-bottom";
import { isChatMessage, type OpenChannel, type Workspace } from "./workspace";

export function ChannelScreen(props: {
  workspace: Workspace;
  onBack: () => void;
  onOpenAgent: (agentId: string) => void;
}) {
  const open = () => props.workspace.state.channel;
  const summary = createMemo(() => props.workspace.state.channels.find((entry) => entry.id === open()?.channelId));
  return (
    <Show when={open()}>
      {(current) => (
        <Show when={summary()}>{(found) => <ChannelView {...props} open={current()} channel={found()} />}</Show>
      )}
    </Show>
  );
}

function ChannelView(props: {
  workspace: Workspace;
  open: OpenChannel;
  channel: ChannelSummary;
  onBack: () => void;
  onOpenAgent: (agentId: string) => void;
}) {
  const { t } = useText();
  let list: HTMLDivElement | undefined;
  let stick: BottomStick | undefined;
  const state = () => props.workspace.state;
  const agents = createMemo(() => composerAgents(state().agents, state()));
  const colors = createMemo(() => {
    const lead =
      state().agents.find((agent) => agent.id === props.channel.leadAgentId) ??
      state().agents.find((agent) => props.channel.members.some((member) => member.agentId === agent.id));
    return lead ? bubbleColors(lead, state().colors[lead.id]) : undefined;
  });
  const entries = createMemo(() =>
    props.open.messages.filter((entry) => !entry.superseded && isChatMessage(entry.message)),
  );
  const mine = (entry: ChannelMessage) => entry.author.kind === "member" && entry.author.id === state().memberId;
  const showsAuthor = (index: number) => {
    const entry = entries()[index];
    const before = entries()[index - 1];
    return Boolean(
      entry && !mine(entry) && (before?.author.id !== entry.author.id || before.author.kind !== entry.author.kind),
    );
  };
  const workers = createMemo((): ChannelWorker[] => {
    const owners = new Set(
      props.open.tasks.flatMap((task) => (task.state === "running" && task.ownerAgentId ? [task.ownerAgentId] : [])),
    );
    if (!owners.size && (props.open.sending || props.channel.activeTasks > 0) && props.channel.leadAgentId)
      owners.add(props.channel.leadAgentId);
    return [...owners].flatMap((id) => {
      const agent = state().agents.find((entry) => entry.id === id);
      return agent ? [{ id, name: agent.name, agent: lookProfile(agent, state()) }] : [];
    });
  });

  createEffect(
    () => props.channel.id,
    () => stick?.toEnd(),
  );
  createEffect(
    () => props.open.sending,
    (sending) => {
      if (sending) stick?.toEnd();
    },
  );
  onSettled(() => {
    if (!list) return undefined;
    stick = stickToBottom(list);
    return stick.stop;
  });

  return (
    <div class="ch-chat" style={colors()}>
      <header class="ch-topbar">
        <button type="button" class="ch-back" aria-label={t("common.back")} onClick={() => props.onBack()}>
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <div class="ch-title ch-channel-title">
          <ChannelAvatar
            members={props.channel.members}
            agents={agents()}
            icon={props.channel.icon ?? null}
            layout="cluster"
          />
          <span class="ch-title-name" dir="auto">
            {props.channel.name}
          </span>
          <span class="ch-title-sub">{t("extension.channel.members", { count: props.channel.members.length })}</span>
        </div>
      </header>
      <div class="ch-list" ref={list} aria-live="polite">
        <Show
          when={entries().length > 0 || props.open.status !== "ready"}
          fallback={
            <div class="ch-empty">
              <strong>{props.channel.name}</strong>
              <span>{t("extension.channel.empty")}</span>
            </div>
          }
        >
          <For each={entries()} keyed={(entry) => entry.id}>
            {(entry, index) => {
              const agent = () =>
                entry().author.kind === "agent"
                  ? state().agents.find((candidate) => candidate.id === entry().author.id)
                  : undefined;
              return (
                <>
                  <Show when={showsAuthor(index())}>
                    <button
                      type="button"
                      class="ch-author"
                      disabled={!agent()}
                      onClick={() => {
                        const found = agent();
                        if (found) props.onOpenAgent(found.id);
                      }}
                    >
                      <Show when={agent()}>
                        {(found) => (
                          <AgentAvatar agent={avatarAgent(found(), state())} motion="idle" class="ch-author-mark" />
                        )}
                      </Show>
                      <span>{agent()?.name ?? entry().author.name}</span>
                    </button>
                  </Show>
                  <ChatMessageBody
                    message={entry().message}
                    own={mine(entry())}
                    agentText={entry().author.kind === "agent"}
                    agents={agents()}
                    media={props.workspace.media}
                    onSelectAgent={(agentId) => props.onOpenAgent(agentId)}
                    onSave={(attachment) => void props.workspace.saveChannelFile(attachment)}
                  />
                </>
              );
            }}
          </For>
        </Show>
        <Show when={workers().length ? workers() : undefined}>
          {(list) => <ChannelActivityIndicator workers={list()} />}
        </Show>
      </div>
      <ChatComposer
        placeholder={t("extension.channel.ask", { name: props.channel.name })}
        error={props.open.error ?? props.open.loadError}
        conversationKey={`channel:${props.channel.id}`}
        drafts={props.workspace.drafts}
        onDismissError={() => props.workspace.clearChannelError()}
        sending={props.open.sending}
        transcribe={props.workspace.transcribe}
        images={{ accepts: true, upload: props.workspace.uploadImage, discard: props.workspace.discardImage }}
        onSend={(text, attachments) => props.workspace.sendToChannel(text, attachments)}
      />
    </div>
  );
}
