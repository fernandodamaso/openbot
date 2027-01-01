import { type ChannelSideThread, canAdministerServer } from "@openbot/contracts/ipc";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import * as Crypto from "expo-crypto";
import { router } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { showsOnline } from "@/features/workspace/model/server-status";
import type { MenuAction } from "@/shared/components/menu-view";
import { haptics } from "@/shared/lib/haptics";
import { showConfirmSheet } from "@/shared/lib/state-feedback";
import { currentText, useText } from "@/shared/lib/text";

const FAILED = {
  archive: "mobile.server.threads.error.close",
  restore: "mobile.server.threads.error.reopen",
  delete: "mobile.chat.threads.error.delete",
} as const satisfies Record<string, MobileTextKey>;

type ThreadCommandType = keyof typeof FAILED;

export function useChannelThreadActions(serverId: string, onDeleted?: () => void) {
  const { t } = useText();
  const { channelStore } = useMobileWorkspaceActions();
  const online = useMobileWorkspaceSelector((workspace) =>
    workspace.servers.some((server) => server.id === serverId && showsOnline(server)),
  );
  const canDelete = useMobileWorkspaceSelector((workspace) =>
    canAdministerServer(workspace.servers.find((server) => server.id === serverId)?.role),
  );
  const [acting, setActing] = useState<ReadonlySet<string>>(() => new Set());
  const pending = useRef(new Set<string>());
  const send = useCallback(
    async (thread: ChannelSideThread, type: ThreadCommandType) => {
      if (pending.current.has(thread.id)) return;
      pending.current.add(thread.id);
      setActing(new Set(pending.current));
      try {
        await channelStore.threadCommand(serverId, {
          type,
          operationId: Crypto.randomUUID(),
          threadId: thread.id,
        });
        if (type !== "delete") return;
        void haptics.notification("success");
        onDeleted?.();
      } catch (cause) {
        const text = currentText();
        const title = text.t(FAILED[type]);
        showFailureAlert(cause, "team", title, text.errorMessage(cause, title));
      } finally {
        pending.current.delete(thread.id);
        setActing(new Set(pending.current));
      }
    },
    [channelStore, serverId, onDeleted],
  );
  const menu = useCallback(
    (thread: ChannelSideThread): MenuAction[] => {
      const disabled = !online || acting.has(thread.id);
      return [
        thread.archived
          ? {
              id: "restore",
              title: t("mobile.server.threads.reopen"),
              image: "arrow.clockwise",
              attributes: { disabled },
            }
          : { id: "archive", title: t("mobile.server.threads.close"), image: "archivebox", attributes: { disabled } },
        {
          id: "edit",
          title: "",
          displayInline: true,
          subactions: [
            { id: "rename", title: t("mobile.chat.threads.rename"), image: "pencil", attributes: { disabled } },
            ...(canDelete
              ? [
                  {
                    id: "delete",
                    title: t("mobile.chat.threads.delete.action"),
                    image: "trash",
                    attributes: { disabled, destructive: true },
                  } satisfies MenuAction,
                ]
              : []),
          ],
        },
      ];
    },
    [online, acting, canDelete, t],
  );
  const run = useCallback(
    (thread: ChannelSideThread, id: string) => {
      if (id === "rename") {
        router.push({ pathname: "/channel-thread-rename", params: { serverId, threadId: thread.id } });
        return;
      }
      if (id === "delete") {
        showConfirmSheet(t("mobile.chat.threads.delete.title"), t("mobile.chat.threads.delete.body"), [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("mobile.chat.threads.delete.action"),
            style: "destructive",
            onPress: () => void send(thread, "delete"),
          },
        ]);
        return;
      }
      if (id !== "archive" && id !== "restore") return;
      void haptics.impact("light");
      void send(thread, id);
    },
    [send, serverId, t],
  );
  return useMemo(() => ({ menu, run }), [menu, run]);
}
