import { useQuery } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import { useCallback, useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AgentChoiceRow, AgentSelectAllMenu } from "@/features/agents/components/agent-choice-list";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useScheduleAgents } from "@/features/servers/components/use-schedule-owners";
import { setScheduleFilter, useScheduleView } from "@/features/servers/model/schedule-view";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { ScreenSearchField } from "@/shared/components/screen-search-field";
import { haptics } from "@/shared/lib/haptics";
import { isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";

type AgentItem =
  | { kind: "title"; key: string; text: string }
  | { kind: "agent"; key: string; agent: MobileAgent; first: boolean; last: boolean };

export function ScheduleFilterAgentsScreen() {
  const { t } = useText();
  const insets = useSafeAreaInsets();
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const queryScope = useQueryScope();
  const { loadRoutineAgentCounts } = useMobileWorkspaceActions();
  const agents = useScheduleAgents(serverId);
  const { filter } = useScheduleView(serverId);
  const [search, setSearch] = useState("");
  const counts = useQuery({
    queryKey: [...queryKeys.serverRoutines(queryScope, serverId), "agent-counts"],
    queryFn: () => loadRoutineAgentCounts(serverId),
    retry: false,
    staleTime: 60_000,
  });
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(filter.agentIds));
  const matches = useMemo(() => {
    const words = search.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
    return agents.filter((agent) => {
      const text = `${agent.name} ${agent.title}`.toLocaleLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [agents, search]);
  const withTitle = t("mobile.server.routines.withRoutines");
  const withoutTitle = t("mobile.server.routines.withoutRoutines");
  const items = useMemo((): AgentItem[] => {
    const group = (title: string | null, members: readonly MobileAgent[]): AgentItem[] =>
      members.length === 0
        ? []
        : [
            ...(title === null ? [] : [{ kind: "title" as const, key: `title:${title}`, text: title }]),
            ...members.map((agent, index) => ({
              kind: "agent" as const,
              key: agent.id,
              agent,
              first: index === 0,
              last: index === members.length - 1,
            })),
          ];
    if (!counts.data) return group(null, matches);
    const scheduled = new Set(counts.data.map(({ agentId }) => agentId));
    return [
      ...group(
        withTitle,
        matches.filter((agent) => scheduled.has(agent.id)),
      ),
      ...group(
        withoutTitle,
        matches.filter((agent) => !scheduled.has(agent.id)),
      ),
    ];
  }, [counts.data, matches, withTitle, withoutTitle]);

  const change = useCallback(
    (ids: ReadonlySet<string>) => {
      setSelected(ids);
      setScheduleFilter(serverId, {
        agentIds: agents.every((agent) => ids.has(agent.id)) ? [] : [...ids],
      });
    },
    [agents, serverId],
  );
  const toggle = useCallback(
    (id: string) => {
      const next = new Set(selected);
      if (!next.delete(id)) next.add(id);
      change(next);
    },
    [change, selected],
  );
  const setAll = (on: boolean) => {
    void haptics.selection();
    const next = new Set(selected);
    for (const agent of matches) {
      if (on) next.add(agent.id);
      else next.delete(agent.id);
    }
    change(next);
  };

  return (
    <>
      <Stack.Screen options={{ title: t("mobile.server.routines.agent") }} />
      <AgentSelectAllMenu
        label={t("mobile.channel.form.agentOptions")}
        selectAll={t("mobile.channel.form.selectAll")}
        deselectAll={t("mobile.channel.form.deselectAll")}
        canSelect={matches.some((agent) => !selected.has(agent.id))}
        canDeselect={matches.some((agent) => selected.has(agent.id))}
        onSelectAll={() => setAll(true)}
        onDeselectAll={() => setAll(false)}
      />
      {isIOS ? (
        <ScreenSearchField
          placeholder={t("mobile.channel.form.searchAgents")}
          value={search}
          onChange={setSearch}
          returnKeyType="search"
        />
      ) : null}
      <FlatList
        className="flex-1 bg-sheet"
        data={items}
        extraData={selected}
        initialNumToRender={14}
        maxToRenderPerBatch={10}
        windowSize={7}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: 12, paddingBottom: insets.bottom + 20 }}
        keyExtractor={(item) => item.key}
        ListHeaderComponent={
          isIOS ? undefined : (
            <View className="px-4 pb-4">
              <ScreenSearchField
                placeholder={t("mobile.channel.form.searchAgents")}
                value={search}
                onChange={setSearch}
                returnKeyType="search"
              />
            </View>
          )
        }
        ListEmptyComponent={
          <Typography.Paragraph type="body-xs" className="px-8 text-grouped-secondary">
            {t("mobile.channel.form.noMatches")}
          </Typography.Paragraph>
        }
        renderItem={({ item }) =>
          item.kind === "title" ? (
            <Typography type="body-xs" className="px-8 pt-4 pb-2 text-grouped-secondary">
              {item.text}
            </Typography>
          ) : (
            <View
              className={`mx-4 overflow-hidden bg-grouped ${item.first ? "rounded-t-grouped" : ""} ${item.last ? "rounded-b-grouped" : ""}`}
            >
              {item.first ? null : <View className="ml-4 h-px bg-grouped-border" />}
              <AgentChoiceRow
                id={item.agent.id}
                name={item.agent.name}
                serverId={serverId}
                avatarSeed={item.agent.avatarSeed}
                avatarHue={item.agent.avatarHue}
                avatarColor={item.agent.avatarColor}
                selected={selected.has(item.agent.id)}
                onToggle={toggle}
              />
            </View>
          )
        }
      />
    </>
  );
}
