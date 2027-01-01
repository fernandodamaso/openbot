import type { MessagingStatusTexts } from "@openbot/contracts/ipc";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";

export function useWhatsAppStatusMessages(serverId: string, workspaceId: string) {
  const { statusMessages } = useMobileWorkspaceActions();
  const client = useQueryClient();
  const queryKey = queryKeys.serverConnector(useQueryScope(), serverId, `whatsapp-status-messages:${workspaceId}`);
  const query = useQuery({
    queryKey,
    retry: false,
    queryFn: () => statusMessages({ platform: "whatsapp", workspaceId }, serverId),
  });
  const save = async (texts: Partial<MessagingStatusTexts>) => {
    const saved = await statusMessages({ platform: "whatsapp", workspaceId, texts }, serverId);
    await client.cancelQueries({ queryKey, exact: true });
    client.setQueryData(queryKey, saved);
  };
  return { query, save };
}
