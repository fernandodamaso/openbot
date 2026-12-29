import type { StorageUsage } from "@openbot/contracts/ipc";
import { type QueryKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";

export function useServerStorage(serverId: string) {
  const { loadServerStorage } = useMobileWorkspaceActions();
  const queryKey = queryKeys.serverStorage(useQueryScope(), serverId);
  const libraryKey = queryKeys.serverLibraryFiles(useQueryScope(), serverId);
  return useHostScan(serverId, { queryKey, otherKey: libraryKey, load: loadServerStorage });
}

export function useLibraryFiles(serverId: string) {
  const { loadLibraryFiles } = useMobileWorkspaceActions();
  const queryKey = queryKeys.serverLibraryFiles(useQueryScope(), serverId);
  const storageKey = queryKeys.serverStorage(useQueryScope(), serverId);
  return useHostScan(serverId, { queryKey, otherKey: storageKey, load: loadLibraryFiles });
}

interface HostScan {
  queryKey: QueryKey;
  otherKey: QueryKey;
  load: (serverId: string, force?: boolean) => Promise<StorageUsage>;
}

function useHostScan(serverId: string, { queryKey, otherKey, load }: HostScan) {
  const available = useMobileWorkspaceSelector((workspace) => workspace.canReadServerStorage(serverId));
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey,
    enabled: available,
    retry: false,
    staleTime: 0,
    queryFn: () => load(serverId),
  });
  return {
    available,
    query,
    async rescan(): Promise<void> {
      await queryClient.fetchQuery({ queryKey, staleTime: 0, queryFn: () => load(serverId, true) });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: otherKey, exact: true }),
        queryClient.invalidateQueries({ queryKey: queryKeys.serverDisk(queryScope, serverId) }),
      ]);
    },
  };
}

export function useServerDisk(serverId: string, enabled: boolean) {
  const { loadServerDisk } = useMobileWorkspaceActions();
  const queryScope = useQueryScope();
  return useQuery({
    queryKey: queryKeys.serverDisk(queryScope, serverId),
    enabled,
    retry: false,
    staleTime: 0,
    queryFn: () => loadServerDisk(serverId),
  });
}
