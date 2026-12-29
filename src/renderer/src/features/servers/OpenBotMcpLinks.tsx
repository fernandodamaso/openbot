import { canAdministerServer, type ServerSummary } from "@openbot/contracts/ipc";
import type { McpManagementState } from "@openbot/contracts/openbot-mcp";
import { OPENBOT_MCP_CAPABILITY } from "@openbot/contracts/team-protocol/openbot-mcp-v1";
import { matchingSourceKeys } from "@openbot/i18n/source";
import { Alert, AlertContent, AlertDescription } from "@openbot/ui";
import { type ServerLinkNode, type ServerLinkState, ServerLinks } from "@openbot/ui/features/servers/ServerLinks";
import { useText } from "@openbot/ui/text";
import { normalizeMessage } from "@openbot/user-errors/reference";
import { createEffect, createMemo, createStore, onCleanup, Show, untrack } from "solid-js";
import type { OpenBotMcpCalls } from "./OpenBotMcpPanel";

export type LinkServer = Pick<
  ServerSummary,
  "id" | "name" | "logoUrl" | "appearance" | "state" | "kind" | "role" | "compatibility"
>;

type HostLinks = {
  hostId: string;
  links: string[];
  issues: McpManagementState["linkIssues"];
  registrationRefused: boolean;
};

const STARTING_SERVER_READ_MS = 3_000;

function pairKey(first: string, second: string) {
  return [first, second].sort().join("|");
}

function managedServer(server: LinkServer) {
  return server.kind === "local" || canAdministerServer(server.role);
}

export function OpenBotMcpLinks(props: {
  serverId: string;
  hostId: string;
  links: string[];
  issues: McpManagementState["linkIssues"];
  registrationRefused: boolean;
  servers: readonly LinkServer[];
  calls: OpenBotMcpCalls;
}) {
  const { t, errorMessage } = useText();
  const [view, setView] = createStore<{
    hosts: Record<string, HostLinks | "asleep" | "none">;
    own: HostLinks;
    pending: Record<string, true>;
    busy: boolean;
    error: string;
  }>({
    hosts: {},
    own: untrack(() => ({
      hostId: props.hostId,
      links: [...props.links],
      issues: props.issues,
      registrationRefused: props.registrationRefused,
    })),
    pending: {},
    busy: false,
    error: "",
  });

  const current = () => props.servers.find((server) => server.id === props.serverId);
  const others = () => props.servers.filter((server) => server.id !== props.serverId && managedServer(server));
  const asleep = (server: LinkServer) => server.state === "offline";
  const hostOf = (serverId: string): string | null => {
    if (serverId === props.serverId) return props.hostId;
    const known = view.hosts[serverId];
    if (known === undefined) return null;
    if (known === "none") return view.own.links.includes(serverId) ? serverId : null;
    if (known !== "asleep") return known.hostId;
    const server = props.servers.find((item) => item.id === serverId);
    return server?.kind === "remote" ? server.id : null;
  };
  const linksOf = (serverId: string): HostLinks | null => {
    if (serverId === props.serverId) return view.own;
    const known = view.hosts[serverId];
    return known && known !== "asleep" && known !== "none" ? known : null;
  };

  async function read(serverId: string): Promise<HostLinks | "none"> {
    try {
      const {
        hostId,
        linkIssues,
        links,
        registrationRefused = false,
      } = await props.calls.manageOpenBotMcp({ action: "list" }, serverId);
      return hostId
        ? { hostId, issues: linkIssues, links: (links ?? []).map((link) => link.hostId), registrationRefused }
        : "none";
    } catch {
      return "none";
    }
  }

  const latestReads = new Map<string, number>();

  const serverById = (id: string) => props.servers.find((server) => server.id === id);

  async function refresh(ids: readonly string[]) {
    const results = await Promise.all(
      ids.map(async (id) => {
        const order = (latestReads.get(id) ?? 0) + 1;
        latestReads.set(id, order);
        const server = untrack(() => serverById(id));
        return { id, order, value: server && asleep(server) ? "asleep" : await read(id) } as const;
      }),
    );
    setView((state) => {
      for (const { id, order, value } of results) if (latestReads.get(id) === order) state.hosts[id] = value;
    });
  }

  const connectionOf = (server: LinkServer) =>
    `${server.state} ${server.compatibility?.capabilities.includes(OPENBOT_MCP_CAPABILITY) ?? false}`;
  const connections = createMemo(() => JSON.stringify(others().map((server) => [server.id, connectionOf(server)])));
  const readConnections = new Map<string, string>();
  let startingServerRead: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  onCleanup(() => {
    closed = true;
    clearTimeout(startingServerRead);
  });

  function readUnansweredServers() {
    const unanswered = untrack(() => others().filter((server) => view.hosts[server.id] === "none"));
    if (unanswered.length) void refresh(unanswered.map((server) => server.id));
  }

  async function readChangedServers(ids: readonly string[]) {
    await refresh(ids);
    if (closed) return;
    clearTimeout(startingServerRead);
    startingServerRead = setTimeout(readUnansweredServers, STARTING_SERVER_READ_MS);
  }

  createEffect(connections, () => {
    const changed = untrack(others).filter((server) => {
      const known = readConnections.get(server.id);
      if (known === connectionOf(server) || (known !== undefined && server.state === "connecting")) return false;
      readConnections.set(server.id, connectionOf(server));
      return true;
    });
    if (changed.length) void readChangedServers(changed.map((server) => server.id));
  });

  const nodes = createMemo((): ServerLinkNode[] => {
    const self = current();
    const list: ServerLinkNode[] = [];
    if (self)
      list.push({ id: self.id, name: self.name, logoUrl: self.logoUrl, appearance: self.appearance, asleep: false });
    for (const server of others()) {
      if (!hostOf(server.id)) continue;
      list.push({
        id: server.id,
        name: server.name,
        logoUrl: server.logoUrl,
        appearance: server.appearance,
        asleep: asleep(server),
      });
    }
    return list;
  });

  const state = (first: string, second: string): ServerLinkState => {
    if (view.pending[pairKey(first, second)]) return "linking";
    const firstHost = hostOf(first);
    const secondHost = hostOf(second);
    if (!firstHost || !secondHost) return "off";
    const firstLinks = linksOf(first);
    const secondLinks = linksOf(second);
    if (!firstLinks && !secondLinks) return "unknown";
    const forward = firstLinks?.links.includes(secondHost) ?? null;
    const backward = secondLinks?.links.includes(firstHost) ?? null;
    const issues = [
      firstLinks?.issues?.find((issue) => issue.hostId === secondHost)?.reason,
      secondLinks?.issues?.find((issue) => issue.hostId === firstHost)?.reason,
    ];
    if ((forward || backward) && unpublished(first, second)) return "unpublished";
    if (issues.includes("ineligible")) return "ineligible";
    if (issues.includes("unverified")) return "unverified";
    if (forward && backward) return "linked";
    if ((forward && backward === null) || (backward && forward === null)) return "waiting";
    return "off";
  };

  const unpublished = (first: string, second: string) =>
    [first, second].find((id) => linksOf(id)?.registrationRefused) ?? "";

  const savedOn = (first: string, second: string) => {
    const secondHost = hostOf(second);
    return secondHost && linksOf(first)?.links.includes(secondHost) ? first : second;
  };

  async function change(first: string, second: string, on: boolean) {
    const a = serverById(first);
    const b = serverById(second);
    const aHost = hostOf(first);
    const bHost = hostOf(second);
    if (!a || !b || !aHost || !bHost) return;
    const key = pairKey(first, second);
    setView((draft) => {
      draft.pending[key] = true;
    });
    let failure = "";
    const sides = [
      [a, bHost, b],
      [b, aHost, a],
    ] as const;
    const peerFirst = on && linksOf(first)?.issues === undefined && linksOf(second)?.issues !== undefined;
    for (const [side, peerHost, peer] of peerFirst ? [...sides].reverse() : sides) {
      if (asleep(side)) continue;
      const input = on
        ? ({ action: "link", peerHostId: peerHost, peerName: peer.name } as const)
        : ({ action: "unlink", peerHostId: peerHost } as const);
      try {
        await props.calls.manageOpenBotMcp(input, side.id);
      } catch (error) {
        failure = matchingSourceKeys(normalizeMessage(error)).includes("error.mcp.linkUnavailable")
          ? t("error.mcp.linkUnpublished", { name: side.name })
          : errorMessage(error, t("server.links.failed", { name: side.name }));
        if (on) break;
      }
    }
    await refresh([a.id, b.id].filter((id) => id !== props.serverId));
    if (first === props.serverId || second === props.serverId) {
      const own = await read(props.serverId);
      if (own !== "none")
        setView((draft) => {
          draft.own = own;
        });
    }
    setView((draft) => {
      delete draft.pending[key];
      if (failure && !draft.error) draft.error = failure;
    });
  }

  async function run(work: () => Promise<void>) {
    if (view.busy) return;
    setView((draft) => {
      draft.busy = true;
      draft.error = "";
    });
    try {
      await work();
    } finally {
      setView((draft) => {
        draft.busy = false;
      });
    }
  }

  return (
    <>
      <Show when={view.error}>
        <Alert role="alert" tone="danger">
          <AlertContent>
            <AlertDescription>{view.error}</AlertDescription>
          </AlertContent>
        </Alert>
      </Show>
      <Show when={nodes().length >= 2}>
        <ServerLinks
          servers={nodes()}
          state={state}
          savedOn={savedOn}
          unpublished={unpublished}
          busy={view.busy}
          onToggle={(first, second, on) => void run(() => change(first, second, on))}
          onLinkAll={(on) =>
            void run(async () => {
              for (const node of nodes().slice(1)) {
                const linked = state(props.serverId, node.id) !== "off";
                if (linked !== on) await change(props.serverId, node.id, on);
              }
            })
          }
        />
      </Show>
    </>
  );
}
