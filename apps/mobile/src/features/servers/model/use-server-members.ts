import { DEFAULT_TEAM_MEMBER_LIMIT } from "@openbot/contracts/input-limits";
import { canAdministerServer } from "@openbot/contracts/ipc";
import type { RemoteTeamInvite } from "@openbot/team-client";
import { runTeamEffect } from "@openbot/team-client";
import { useQuery } from "@tanstack/react-query";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useLockedMutation } from "@/features/servers/model/use-locked-action";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { organizationExcludesGuests } from "@/features/workspace/model/server-status";
import type { MobileServer } from "@/features/workspace/model/workspace-types";

function isPendingInvite(invite: RemoteTeamInvite, now: number): boolean {
  return (invite.permanent || !invite.usedAt) && !invite.revokedAt && invite.expiresAt > now;
}

export function serverMemberLimit(server: Pick<MobileServer, "memberLimit">): number {
  return server.memberLimit ?? DEFAULT_TEAM_MEMBER_LIMIT;
}

export function useServerMembers(serverId: string) {
  const server = useMobileWorkspaceSelector((workspace) => workspace.servers.find((item) => item.id === serverId));
  const { teamDirectory } = useMobileWorkspaceActions();
  const queryScope = useQueryScope();
  const canManage = canAdministerServer(server?.role);
  const members = useQuery({
    queryKey: queryKeys.serverMembers(queryScope, serverId),
    enabled: Boolean(server),
    retry: false,
    gcTime: 0,
    queryFn: () => runTeamEffect(teamDirectory.listMembers(serverId)),
  });
  const invites = useQuery({
    queryKey: queryKeys.serverInvites(queryScope, serverId),
    enabled: canManage,
    retry: false,
    gcTime: 0,
    queryFn: () => runTeamEffect(teamDirectory.listInvites(serverId)),
  });
  const { action, perform } = useLockedMutation({
    success: () => {
      void members.refetch();
      if (canManage) void invites.refetch();
    },
  });
  const now = Date.now();
  const activeMembers = members.data?.filter((member) => member.status === "active");
  const pendingInvites = invites.data?.filter((invite) => isPendingInvite(invite, now));
  const memberLimit = server ? serverMemberLimit(server) : DEFAULT_TEAM_MEMBER_LIMIT;
  const countedMembers = organizationExcludesGuests(server)
    ? activeMembers?.filter((member) => !member.guest)
    : activeMembers;
  return {
    server,
    teamDirectory,
    canManage,
    members,
    invites,
    activeMembers,
    pendingInvites,
    memberLimit,
    membersFull: (countedMembers?.length ?? 0) >= memberLimit,
    countedMembers,
    action,
    perform,
    refresh() {
      void members.refetch();
      if (canManage) void invites.refetch();
    },
  };
}
