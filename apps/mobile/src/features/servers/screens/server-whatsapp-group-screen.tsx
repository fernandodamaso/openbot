import { router, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import { useState } from "react";
import { ServerQueryState } from "@/features/servers/components/server-query-state";
import { ServerUnavailablePage } from "@/features/servers/components/server-unavailable-page";
import { WhatsAppActionError } from "@/features/servers/components/whatsapp-action-error";
import { useServerUnavailableCause } from "@/features/servers/model/server-unavailable-cause";
import {
  useConnectorAction,
  useServerConnectors,
  useWhatsAppGroups,
} from "@/features/servers/model/use-server-connectors";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { useText } from "@/shared/lib/text";

export function ServerWhatsAppGroupScreen() {
  const { t } = useText();
  const { serverId, workspaceId } = useLocalSearchParams<{ serverId: string; workspaceId: string }>();
  const { server, whatsappAvailable, whatsapp } = useServerConnectors(serverId, null);
  const groups = useWhatsAppGroups(serverId, workspaceId ?? "", whatsappAvailable && Boolean(workspaceId));
  const { addWhatsAppSender } = useMobileWorkspaceActions();
  const whatsappCause = useServerUnavailableCause(serverId, (checks) => checks.canManageWhatsAppConnector(serverId));
  const action = useConnectorAction(whatsapp.refetch);
  const [search, setSearch] = useState("");
  if (!server || !whatsappAvailable || !workspaceId)
    return (
      <ServerUnavailablePage
        serverId={serverId}
        cause={workspaceId ? whatsappCause : null}
        message={whatsappCause === "permission" ? t("mobile.server.connectors.unavailable") : undefined}
      />
    );
  const list = groups.data?.groups;
  if (!list)
    return (
      <SettingsContent>
        <ServerQueryState
          title={t("mobile.server.connectors.whatsapp.groupsLoadFailed")}
          loading={t("mobile.server.connectors.whatsapp.groupsLoading")}
          query={groups}
        />
      </SettingsContent>
    );
  const allowed = whatsapp.data?.accounts.find((entry) => entry.workspaceId === workspaceId)?.allowedSenders ?? [];
  const added = (groupId: string) => allowed.some((sender) => sender.id === groupId);
  const query = search.trim().toLocaleLowerCase();
  const matches = query ? list.filter((group) => group.name.toLocaleLowerCase().includes(query)) : list;
  const add = (group: { id: string; name: string }) =>
    void action
      .perform(async () => {
        await addWhatsAppSender({ workspaceId, sender: { kind: "group", id: group.id, name: group.name } }, server.id);
      })
      .then((done) => {
        if (done && router.canGoBack()) router.back();
      });
  return (
    <SettingsContent>
      <SettingsNote>{t("mobile.server.connectors.whatsapp.groupDescription")}</SettingsNote>
      <WhatsAppActionError error={action.error} className="-mt-4 px-4" />
      {list.length === 0 ? (
        <SettingsNote>{t("mobile.server.connectors.whatsapp.groupsEmpty")}</SettingsNote>
      ) : (
        <>
          <SheetFormField
            label={t("mobile.server.connectors.whatsapp.groupSearch")}
            hideLabel
            placeholder={t("mobile.server.connectors.whatsapp.groupSearch")}
            autoCorrect={false}
            returnKeyType="search"
            value={search}
            onChangeText={setSearch}
          />
          {matches.length === 0 ? (
            <SettingsNote>{t("mobile.server.connectors.whatsapp.groupsNoMatch")}</SettingsNote>
          ) : (
            <SettingsSection>
              {matches.map((group) => {
                const done = added(group.id);
                return (
                  <SettingsRow
                    key={group.id}
                    disclosure={false}
                    disabled={action.busy || done}
                    accessibilityLabel={t("mobile.server.connectors.rowAction", {
                      action: t(
                        done ? "mobile.server.connectors.whatsapp.groupAdded" : "mobile.server.connectors.whatsapp.add",
                      ),
                      name: group.name,
                    })}
                    trailing={
                      <Typography.Paragraph type="body-xs" className={done ? "text-grouped-secondary" : "text-accent"}>
                        {t(
                          done
                            ? "mobile.server.connectors.whatsapp.groupAdded"
                            : "mobile.server.connectors.whatsapp.add",
                        )}
                      </Typography.Paragraph>
                    }
                    onPress={done ? undefined : () => add(group)}
                  >
                    <Typography.Paragraph numberOfLines={1}>{group.name}</Typography.Paragraph>
                  </SettingsRow>
                );
              })}
            </SettingsSection>
          )}
        </>
      )}
    </SettingsContent>
  );
}
