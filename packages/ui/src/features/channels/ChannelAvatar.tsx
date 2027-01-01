import { GlowBadge } from "@norbert_bodziony/bloub/glow";
import type { AvatarHue, ChannelIcon, ChannelIconName, ChannelMember } from "@openbot/contracts/ipc";
import { UsersRound } from "@openbot/ui";
import { avatarHueSwatch } from "@openbot/ui/bloub-avatar";
import { createMemo, createSignal, For, Show } from "solid-js";
import type { ComposerAgent } from "../../data";
import { AgentAvatar } from "../agents/AgentAvatar";
import { showsGlowAvatar } from "../agents/glow-avatar";
import { CHANNEL_ICONS, knownChannelIcon } from "./channel-icons";

const ROW_LIMIT = 3;
const CLUSTER_CELLS = 4;

interface ChannelAvatarProps {
  members: ChannelMember[];
  agents: readonly ComposerAgent[];
  layout?: "row" | "cluster";
  icon?: ChannelIcon | null | undefined;
  imageUrl?: string | null | undefined;
}

export function ChannelAvatar(props: ChannelAvatarProps) {
  const [failedUrl, setFailedUrl] = createSignal<string | null>(null);
  const imageUrl = () => (props.imageUrl && props.imageUrl !== failedUrl() ? props.imageUrl : null);
  const icon = () => knownChannelIcon(props.icon);
  const hasPicture = () => Boolean(imageUrl() || icon());
  return (
    <Show when={hasPicture()} fallback={<MemberFaces {...props} />}>
      <span
        class={["channel-avatar", "channel-avatar-picture", { "channel-avatar-cluster": props.layout === "cluster" }]}
        aria-hidden="true"
      >
        <Show when={imageUrl()} fallback={<Show when={icon()}>{(choice) => <ChannelIconTile {...choice()} />}</Show>}>
          {(url) => (
            <img
              class="channel-picture channel-picture-image"
              src={url()}
              alt=""
              draggable={false}
              onError={() => setFailedUrl(url())}
            />
          )}
        </Show>
      </span>
    </Show>
  );
}

export function ChannelIconTile(props: { name: ChannelIconName; hue: AvatarHue }) {
  return (
    <span class="channel-picture" style={{ "--channel-picture-hue": avatarHueSwatch(props.hue) }} aria-hidden="true">
      <Show when={props.name} keyed>
        {(name) => {
          const Glyph = CHANNEL_ICONS[name].component;
          return <Glyph aria-hidden="true" />;
        }}
      </Show>
    </span>
  );
}

const agentsByIdCache = new WeakMap<readonly ComposerAgent[], Map<string, ComposerAgent>>();

function agentsById(agents: readonly ComposerAgent[]): Map<string, ComposerAgent> {
  let indexed = agentsByIdCache.get(agents);
  if (!indexed) {
    indexed = new Map(agents.map((agent) => [agent.id, agent]));
    agentsByIdCache.set(agents, indexed);
  }
  return indexed;
}

export function showsGlowChannel(
  channel: { members: ChannelMember[]; icon?: ChannelIcon | null; imageUrl?: string | null },
  agents: readonly ComposerAgent[],
): boolean {
  if (channel.members.length === 0 || channel.imageUrl || knownChannelIcon(channel.icon)) return false;
  return channel.members.every((member) => showsGlowAvatar(agentsById(agents).get(member.agentId)));
}

function MemberFaces(props: ChannelAvatarProps) {
  const agentFor = (member: ChannelMember) => agentsById(props.agents).get(member.agentId);
  const members = createMemo(() => {
    const seen = new Set<string>();
    return props.members.filter((member) => !seen.has(member.agentId) && Boolean(seen.add(member.agentId)));
  });
  const cluster = () => props.layout === "cluster";
  const shown = () => {
    if (!cluster()) return members().slice(0, ROW_LIMIT);
    if (members().length <= CLUSTER_CELLS) return members();
    const countWithThreeFaces = members().length - (CLUSTER_CELLS - 1);
    return members().slice(0, countWithThreeFaces >= 10 ? CLUSTER_CELLS - 2 : CLUSTER_CELLS - 1);
  };
  const hidden = () => members().length - shown().length;
  const showsCount = () => cluster() && hidden() > 0;
  const glow = createMemo(() => cluster() && showsGlowChannel({ members: props.members }, props.agents));
  return (
    <span
      class={[
        "channel-avatar",
        {
          "channel-avatar-cluster": cluster(),
          "channel-avatar-cluster-glow": glow(),
          "channel-avatar-overflow": showsCount(),
        },
      ]}
      aria-hidden="true"
    >
      <Show when={members().length} fallback={<UsersRound />}>
        <For each={shown()} keyed={(member) => member.agentId}>
          {(member) => {
            const agent = createMemo(() => agentFor(member()));
            return <AgentAvatar agent={agent()} seed={agent()?.avatarSeed ?? member().agentId} />;
          }}
        </For>
        <Show when={showsCount()}>
          <Show when={glow()} fallback={<span class="channel-avatar-count">+{hidden()}</span>}>
            <GlowBadge
              class="channel-avatar-glow-count"
              kind="count"
              size="var(--channel-avatar-count)"
              glow={false}
              ring="var(--agent-avatar-outline, transparent)"
              ringWidth={2}
            >
              +{hidden()}
            </GlowBadge>
          </Show>
        </Show>
      </Show>
    </span>
  );
}
