import type { AgentBackupModelSettings, AgentBackupModels, AgentModelChoice } from "@openbot/contracts/ipc";
import {
  type BackupModelCopy,
  readBackupModelCopies,
  writeBackupModelCopies,
} from "@openbot/team-client/backup-model-copies";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigation } from "expo-router";
import { Typography } from "heroui-native";
import { useRef, useState } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import {
  type MobileAgent,
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { sameAgentsApartFromPreview } from "@/features/workspace/model/directory-agents";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { SaveError } from "@/shared/components/save-error";
import { haptics } from "@/shared/lib/haptics";
import { useSaveFailure } from "@/shared/lib/save-failure";
import { showConfirmSheet } from "@/shared/lib/state-feedback";
import { useText } from "@/shared/lib/text";

const SHOWN_NAMES = 5;

export function AgentBackupModelsCopy({
  agent,
  own,
  ownModel,
  backupModels,
  enabled,
}: {
  agent: MobileAgent;
  own: AgentModelChoice;
  ownModel: string;
  backupModels: AgentBackupModels;
  enabled: boolean;
}) {
  const { t, format, errorMessage } = useText();
  const workspace = useMobileWorkspaceActions();
  const queryClient = useQueryClient();
  const queryScope = useQueryScope();
  const agents = useMobileWorkspaceSelector((current) => current.agents, sameAgentsApartFromPreview);
  const { failure, fail, clear } = useSaveFailure();
  const [working, setWorking] = useState(false);
  const pending = useRef(false);
  const navigation = useNavigation();
  const { serverId } = agent;
  const others = agents.filter((candidate) => candidate.serverId === serverId && candidate.id !== agent.id);
  if (others.length === 0) return null;

  const names = (list: readonly { name: string }[]) => {
    const all = list.map((candidate) => candidate.name);
    if (all.length <= SHOWN_NAMES + 1) return format.list(all);
    return t("mobile.server.incomingMcp.agentsMore", {
      names: format.list(all.slice(0, SHOWN_NAMES)),
      count: all.length - SHOWN_NAMES,
    });
  };

  async function runOnce(work: () => Promise<void>): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    setWorking(true);
    clear();
    try {
      await work();
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }

  const write = (copies: readonly BackupModelCopy<MobileAgent>[], unchecked: string | null) =>
    runOnce(async () => {
      const failures = await writeBackupModelCopies(copies, async (agentId, models) => {
        const saved = await workspace.updateAgentBackupModels({ agentId, backupModels: models }, serverId);
        queryClient.setQueryData<AgentBackupModelSettings | null>(
          queryKeys.agentRecord(queryScope, serverId, agentId, "backup-models"),
          saved,
        );
      });
      const [first] = failures;
      if (!first) {
        if (unchecked) fail(undefined, unchecked);
        else void haptics.notification("success");
        return;
      }
      fail(
        first.error,
        t("mobile.agent.backupModels.copyFailed", {
          names: names(failures.map(({ copy }) => copy.agent)),
          reason: errorMessage(first.error, t("mobile.agent.host.failed")),
        }),
      );
    });

  const check = () =>
    runOnce(async () => {
      const result = await readBackupModelCopies({ agentId: agent.id, own, backupModels }, others, {
        read: (agentId) => workspace.loadAgentBackupModels(agentId, serverId),
        accounts: () => workspace.loadProviderAccounts(serverId),
      }).catch((error: unknown) => {
        fail(error, errorMessage(error, t("mobile.agent.backupModels.readFailed")));
        return null;
      });
      if (!result || !navigation.isFocused()) return;
      const { copies, unread } = result;
      const unchecked = unread.length > 0 ? t("mobile.agent.backupModels.copyUnread", { names: names(unread) }) : null;
      if (copies.length === 0) {
        if (unchecked) fail(undefined, unchecked);
        else showConfirmSheet(t("mobile.agent.backupModels.copyNone", { model: ownModel }));
        return;
      }
      showConfirmSheet(
        t("mobile.agent.backupModels.copyTitle", { count: copies.length }),
        [
          names(copies.map((copy) => copy.agent)),
          t("mobile.agent.backupModels.copyDescription", { name: agent.name }),
          ...(unchecked ? [unchecked] : []),
        ].join("\n\n"),
        [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("mobile.agent.backupModels.copyConfirm"), onPress: () => void write(copies, unchecked) },
        ],
      );
    });

  return (
    <>
      <SettingsSection>
        <SettingsRow
          disabled={!enabled || working}
          disclosure={false}
          supportingText={working ? t("mobile.agent.backupModels.copyReading") : undefined}
          onPress={() => void check()}
        >
          <Typography.Paragraph numberOfLines={2} className="text-accent">
            {t("mobile.agent.backupModels.copy", { model: ownModel })}
          </Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
      <SaveError error={failure?.message ?? null} cause={failure?.cause} />
    </>
  );
}
