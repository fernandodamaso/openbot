import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { ChatRowHeading } from "@/features/agents/components/chat-row";
import { DRAFT_THREAD_ID } from "@/features/chat/components/chat-thread-menu";
import { ThreadAgentAvatar } from "@/features/servers/components/thread-agent-avatar";
import { useServerTasks } from "@/features/servers/model/use-server-tasks";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { ScreenSearchField } from "@/shared/components/screen-search-field";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

const AVATAR_SIZE = 30;

export function NewTaskScreen() {
  const { t } = useText();
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { agents, tasks, online, supported } = useServerTasks(serverId, { enabled: false });
  const [search, setSearch] = useState("");
  const ordered = useMemo(() => {
    const latest = new Map<string, number>();
    for (const task of tasks) {
      latest.set(task.agentId, Math.max(latest.get(task.agentId) ?? 0, Date.parse(task.updatedAt)));
    }
    return agents
      .map((agent, index) => ({ agent, index, latest: latest.get(agent.id) ?? 0 }))
      .sort((a, b) => b.latest - a.latest || a.index - b.index)
      .map(({ agent }) => agent);
  }, [agents, tasks]);
  const words = search.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const matches = ordered.filter((agent) => {
    const text = `${agent.name} ${agent.title}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });

  const choose = (agent: MobileAgent) => {
    void haptics.selection();
    router.back();
    router.push({ pathname: "/task/[taskId]", params: { serverId, agentId: agent.id, taskId: DRAFT_THREAD_ID } });
  };

  return (
    <SettingsContent>
      <Stack.Screen options={{ title: t("mobile.server.threads.new") }} />
      <ScreenSearchField
        placeholder={t("mobile.server.threads.searchAgents")}
        value={search}
        onChange={setSearch}
        returnKeyType="search"
      />
      {!online || !supported ? (
        <SettingsNote>{t(online ? "mobile.server.threads.unsupported" : "mobile.server.threads.offline")}</SettingsNote>
      ) : agents.length === 0 ? (
        <SettingsNote>{t("mobile.server.threads.noAgents")}</SettingsNote>
      ) : matches.length === 0 ? (
        <SettingsNote>{t("mobile.server.threads.noAgentMatches")}</SettingsNote>
      ) : (
        <SettingsSection>
          {matches.map((agent) => (
            <SettingsRow
              key={agent.id}
              accessibilityLabel={t("mobile.server.threads.agentLabel", { name: agent.name })}
              leading={<ThreadAgentAvatar agent={agent} size={AVATAR_SIZE} />}
              onPress={() => choose(agent)}
            >
              <ChatRowHeading name={agent.name} title={agent.title.trim()} trailing={null} />
            </SettingsRow>
          ))}
        </SettingsSection>
      )}
    </SettingsContent>
  );
}
