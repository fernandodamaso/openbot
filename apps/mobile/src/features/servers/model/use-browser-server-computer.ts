import type { BrowserServerComputer } from "@openbot/contracts/ipc";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useBrowserComputerName } from "@/features/servers/model/use-server-browser-proxies";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { useText } from "@/shared/lib/text";

export function useBrowserServerComputer(serverId: string) {
  const available = useMobileWorkspaceSelector((workspace) => workspace.canReadBrowserServerComputer(serverId));
  const actions = useMobileWorkspaceActions();
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  const queryKey = queryKeys.browserServerComputer(queryScope, serverId);
  const query = useQuery({
    queryKey,
    enabled: available,
    retry: false,
    staleTime: 0,
    queryFn: () => actions.loadBrowserServerComputer(serverId),
  });

  return {
    state: available ? query.data : undefined,
    async stop(): Promise<void> {
      queryClient.setQueryData(queryKey, await actions.stopBrowserServerComputer(serverId));
    },
  };
}

export function useBrowserServerComputerStatus() {
  const { t } = useText();
  const computerName = useBrowserComputerName();
  return (computer: BrowserServerComputer | null): string => {
    if (!computer) return t("mobile.agent.browserComputer.desktopOnly");
    const name = computerName(computer);
    return computer.online
      ? t("mobile.agent.browserComputer.online", { computer: name })
      : t("mobile.agent.browserComputer.offline", { computer: name });
  };
}
