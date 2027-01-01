import type { ServerClaim } from "@openbot/contracts/hosted-servers";
import type { OpenBotDesktopApi, RunnerSshProgress, RunnerUnknownHost, ServerSummary } from "@openbot/contracts/ipc";
import type { InstallServerOverSsh, InstallServerStep } from "@openbot/ui/features/servers/InstallServerDialog";
import { createMemo, createStore, onCleanup, onSettled, Show, untrack } from "solid-js";
import { LateWindow } from "../../LateScreen";
import { InstallServerDialog } from "../../lazy-views";
import { retryNewServer } from "./new-server-retry";

type InstallServerSshCalls = Pick<OpenBotDesktopApi["runners"], "addOverSsh" | "cancelAddOverSsh" | "onSshProgress">;

export interface InstallServerOverlayProps {
  open: boolean;
  servers: readonly ServerSummary[];
  createClaim: () => Promise<ServerClaim>;
  retryConnection: (serverId: string) => Promise<unknown>;
  runners?: InstallServerSshCalls | undefined;
  onSetUpWithAgent?: (() => void) | undefined;
  onOpenServer: (serverId: string) => void;
  onClose: () => void;
}

export function InstallServerOverlay(props: InstallServerOverlayProps) {
  return (
    <Show when={props.open}>
      <LateWindow onClose={props.onClose}>
        <InstallServerSession {...props} />
      </LateWindow>
    </Show>
  );
}

interface InstallServerState {
  step: "making" | "waiting" | "expired" | "failed";
  claim: ServerClaim | null;
  error: unknown;
  knownIds: readonly string[];
  sshProgress: RunnerSshProgress | null;
  sshError: unknown;
  sshServerId: string | null;
  sshUnknown: RunnerUnknownHost | null;
}

function InstallServerSession(props: InstallServerOverlayProps) {
  const [state, setState] = createStore<InstallServerState>({
    step: "making",
    claim: null,
    error: null,
    knownIds: [],
    sshProgress: null,
    sshError: null,
    sshServerId: null,
    sshUnknown: null,
  });
  let request = 0;
  let expiry: number | undefined;
  let sshRequest = 0;
  onCleanup(() => {
    request += 1;
    window.clearTimeout(expiry);
    cancelSsh();
  });

  function cancelSsh(): void {
    if (untrack(() => state.sshProgress) === null) return;
    sshRequest += 1;
    void props.runners?.cancelAddOverSsh();
    setState((draft) => {
      draft.sshProgress = null;
    });
  }

  async function installOverSsh(runners: InstallServerSshCalls, address: string, trust: string | null): Promise<void> {
    const current = ++sshRequest;
    setState((draft) => {
      draft.sshError = null;
      draft.sshUnknown = null;
      draft.sshProgress = { stage: "checking", detail: null };
    });
    const stop = runners.onSshProgress((progress) => {
      if (current !== sshRequest) return;
      setState((draft) => {
        draft.sshProgress = progress;
      });
    });
    try {
      const added = await runners.addOverSsh({ address, install: true, trust });
      if (current !== sshRequest) return;
      setState((draft) => {
        draft.sshServerId = added.state === "added" ? added.serverId : null;
        draft.sshUnknown = added.state === "unknownHost" ? added : null;
        draft.sshProgress = null;
      });
    } catch (error) {
      if (current !== sshRequest) return;
      const online = untrack(() => props.servers.filter(({ state: connection }) => connection === "online"));
      setState((draft) => {
        draft.sshError = error;
        draft.sshProgress = null;
        draft.knownIds = [...draft.knownIds, ...online.map(({ id }) => id)];
      });
    } finally {
      stop();
    }
  }

  async function newCommand(): Promise<void> {
    const current = ++request;
    window.clearTimeout(expiry);
    const knownIds = untrack(() => props.servers.map((server) => server.id));
    setState((draft) => {
      draft.step = "making";
      draft.claim = null;
      draft.error = null;
      draft.knownIds = knownIds;
    });
    try {
      const claim = await props.createClaim();
      if (current !== request) return;
      setState((draft) => {
        draft.step = "waiting";
        draft.claim = claim;
      });
      expiry = window.setTimeout(
        () => {
          setState((draft) => {
            draft.step = "expired";
          });
        },
        Math.max(0, claim.expiresAt - Date.now()),
      );
    } catch (error) {
      if (current !== request) return;
      setState((draft) => {
        draft.step = "failed";
        draft.error = error;
      });
    }
  }

  onSettled(() => {
    void newCommand();
  });

  const newServer = createMemo(() => {
    if (state.sshServerId !== null) return props.servers.find((server) => server.id === state.sshServerId);
    if (state.step !== "waiting" && state.step !== "expired") return undefined;
    const known = new Set(state.knownIds);
    return props.servers.find((server) => server.kind === "remote" && !known.has(server.id));
  });

  retryNewServer(newServer, (serverId) => props.retryConnection(serverId));

  function step(): InstallServerStep {
    if (state.sshProgress !== null) return state.step;
    const server = newServer();
    if (!server) return state.step;
    return server.state === "online" ? "connected" : "starting";
  }

  function serverName(): string | null {
    return newServer()?.name ?? null;
  }

  function ssh(): InstallServerOverSsh | undefined {
    const { runners } = props;
    if (!runners) return undefined;
    return {
      progress: state.sshProgress,
      error: state.sshError,
      unknown: state.sshUnknown,
      install: (address, trust) => void installOverSsh(runners, address, trust),
      cancel: cancelSsh,
    };
  }

  return (
    <InstallServerDialog
      ssh={ssh()}
      step={step()}
      claim={state.claim}
      serverName={serverName()}
      error={state.error}
      onNewCommand={() => void newCommand()}
      onSetUpWithAgent={props.onSetUpWithAgent}
      onOpenServer={() => {
        const server = newServer();
        if (!server) return;
        props.onClose();
        props.onOpenServer(server.id);
      }}
      onClose={props.onClose}
    />
  );
}
