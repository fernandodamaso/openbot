import { hostedPlanDisk } from "@openbot/contracts/hosted-servers";
import {
  LOCAL_SERVER_ID,
  type RemovableRuntimes,
  type StorageDisk,
  type TeamMemberSummary,
} from "@openbot/contracts/ipc";
import { leavesFilesOut } from "@openbot/team-client/stored-files";
import { MachineResources } from "@openbot/ui/features/files/MachineResources";
import { RetentionLoadError, RetentionSection } from "@openbot/ui/features/files/RetentionSection";
import { StorageOverview } from "@openbot/ui/features/files/StorageOverview";
import { BackgroundProcessesSection } from "@openbot/ui/features/settings/BackgroundProcessesSection";
import { createEffect, createSignal, Show, untrack } from "solid-js";
import { type FilesPort, filesPort } from "./files-port";
import { createMachineResources } from "./machine-resources";
import { createServerBackgroundProcesses } from "./server-background-processes";
import { createServerRetention, type RetentionDraft } from "./server-retention";
import { createServerAgents, createStorageUsage } from "./storage-usage";

export interface ServerStorageOptions {
  hostName: string;
  canManage: boolean;
  opensApps: boolean;
  onOpenAgent: (agentId: string) => void;
  onShowMessage: (agentId: string, messageId: string) => void;
  members?: readonly TeamMemberSummary[];
  calls?: FilesPort;
  backgroundProcesses?: boolean;
  retention?: boolean;
}

export function ServerStoragePanel(
  props: ServerStorageOptions & {
    serverId: string;
    storageGb?: number | null;
    retentionDraft: RetentionDraft;
  },
) {
  const calls = () => props.calls ?? filesPort();
  const storage = createStorageUsage(() => ({ serverId: props.serverId, input: { scope: "host" } }), calls);
  const machine = createMachineResources(() => ({ serverId: props.serverId, canManage: props.canManage }), calls);
  const { agents, reload: reloadAgents } = createServerAgents(() => props.serverId, calls);
  const processes = createServerBackgroundProcesses(
    () => ({
      serverId: props.serverId,
      shown: props.canManage && props.backgroundProcesses === true && calls().backgroundProcesses !== undefined,
    }),
    calls,
  );

  const retention = createServerRetention(
    () => ({ serverId: props.serverId, shown: props.retention === true && calls().retention !== undefined }),
    calls,
    untrack(() => props.retentionDraft),
  );

  function readAfterScan<Source, Value>(
    source: () => Source | undefined,
    read: (source: Source, scan: string) => Promise<Value>,
    show: (value: Value) => void,
    fallback: Value,
  ): void {
    createEffect(
      () => [storage.state.usage?.scannedAt, source()] as const,
      ([scan, port]) => {
        if (!scan || !port) return;
        let current = true;
        read(port, scan)
          .then((value) => {
            if (current) show(value);
          })
          .catch(() => {
            if (current) show(fallback);
          });
        return () => {
          current = false;
        };
      },
    );
  }

  const runtimes = () => {
    const { getRemovableRuntimes, removeRemovableRuntimes } = calls().storage;
    return props.serverId === LOCAL_SERVER_ID && getRemovableRuntimes && removeRemovableRuntimes
      ? { getRemovableRuntimes, removeRemovableRuntimes }
      : undefined;
  };
  const noRuntimes: RemovableRuntimes = { bytes: 0, providers: [] };
  const [removableRuntimes, setRemovableRuntimes] = createSignal<RemovableRuntimes>(noRuntimes);
  readAfterScan(runtimes, (port) => port.getRemovableRuntimes(), setRemovableRuntimes, noRuntimes);

  async function removeRuntimes(): Promise<void> {
    const port = runtimes();
    if (!port) return;
    try {
      setRemovableRuntimes(await port.removeRemovableRuntimes());
    } finally {
      await storage.refresh(true);
    }
  }

  const gameEngine = () => {
    const { getGameEngineBytes, removeGameEngine } = calls().storage;
    return props.serverId === LOCAL_SERVER_ID && getGameEngineBytes && removeGameEngine
      ? { getGameEngineBytes, removeGameEngine }
      : undefined;
  };
  const [gameEngineBytes, setGameEngineBytes] = createSignal(0);
  readAfterScan(gameEngine, (port) => port.getGameEngineBytes(), setGameEngineBytes, 0);

  async function removeEngine(): Promise<void> {
    const port = gameEngine();
    if (!port) return;
    try {
      setGameEngineBytes(await port.removeGameEngine());
    } finally {
      await storage.refresh(true);
    }
  }

  const [disk, setDisk] = createSignal<{ scan: string; disk: StorageDisk } | null>(null);
  readAfterScan(
    () => (props.storageGb ? calls().storage.getDisk : undefined),
    async (getDisk, scan) => {
      const answer = await getDisk(props.serverId);
      return answer ? { scan, disk: answer } : null;
    },
    setDisk,
    null,
  );
  const freeBytes = () => {
    const scan = storage.state.usage;
    const read = disk();
    if (!scan) return null;
    return props.storageGb && read?.scan === scan.scannedAt
      ? hostedPlanDisk(read.disk, props.storageGb).freeBytes
      : scan.freeBytes;
  };

  const usage = () => storage.state.usage;

  return (
    <StorageOverview
      hostName={props.hostName}
      state={storage.scanState()}
      error={storage.error()}
      scannedAt={usage()?.scannedAt ?? null}
      breakdown={usage()?.breakdown ?? []}
      freeBytes={freeBytes()}
      hostedPlan={Boolean(props.storageGb)}
      agents={agents()}
      agentUsage={usage()?.agents ?? []}
      conversations={usage()?.conversations ?? []}
      files={usage()?.files ?? []}
      leavesFilesOut={leavesFilesOut(usage())}
      canManage={props.canManage}
      onRescan={() => {
        reloadAgents();
        void storage.refresh(true);
      }}
      opensApps={props.opensApps}
      onOpenAgent={props.onOpenAgent}
      onOpenConversation={(conversationId) => {
        const agentId = usage()?.conversations.find((chat) => chat.id === conversationId)?.agentId;
        if (agentId) props.onOpenAgent(agentId);
      }}
      onClear={storage.clear}
      runtimeBytes={runtimes() ? removableRuntimes().bytes : 0}
      runtimeProviders={removableRuntimes().providers}
      onRemoveRuntimes={removeRuntimes}
      gameEngineBytes={gameEngine() ? gameEngineBytes() : 0}
      onRemoveGameEngine={removeEngine}
      onPreviewFile={(file) => void storage.fileAction(file, "open", { onShowInChat: () => undefined })}
      retention={
        <Show
          when={retention.state.policy}
          fallback={<Show when={retention.state.loadFailed}>{<RetentionLoadError />}</Show>}
        >
          {(policy) => (
            <RetentionSection
              policy={policy()}
              draft={props.retentionDraft.read(props.serverId)}
              onDraftChange={(draft) => props.retentionDraft.write(props.serverId, draft)}
              onPreview={retention.preview}
              onSave={retention.save}
            />
          )}
        </Show>
      }
      machine={
        <>
          <Show when={machine.state.available}>
            <MachineResources
              metrics={machine.state.metrics}
              error={machine.state.error}
              alerts={machine.state.alerts}
              members={props.members ?? []}
              onChangeAlerts={machine.saveAlerts}
            />
          </Show>
          <Show when={processes.state.processes}>
            {(list) => (
              <BackgroundProcessesSection
                processes={list()}
                loadFailed={processes.state.loadFailed}
                agents={processes.state.agents}
                stopping={processes.state.stopping}
                onStop={processes.stop}
              />
            )}
          </Show>
        </>
      }
      onFileAction={(file, action) =>
        storage.fileAction(file, action, {
          onShowInChat: (row) => {
            if (row.agentId && row.messageId) props.onShowMessage(row.agentId, row.messageId);
          },
        })
      }
    />
  );
}
