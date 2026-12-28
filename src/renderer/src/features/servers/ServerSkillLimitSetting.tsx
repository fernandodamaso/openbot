import type { HostAgentSkillLimit, OpenBotDesktopApi } from "@openbot/contracts/ipc";
import { useText } from "@openbot/ui/text";
import { ServerChoiceSetting } from "./ServerChoiceSetting";
import { defineServerSettingStore, type RunServerSettingAction } from "./server-setting-store";

export type HostSkillLimitCalls = Pick<OpenBotDesktopApi["hostAdmin"], "getAgentSkillLimit" | "setAgentSkillLimit">;

export interface ServerSkillLimitOptions {
  calls?: HostSkillLimitCalls;
}

const createSetting = defineServerSettingStore<HostAgentSkillLimit>();

export function ServerSkillLimitSetting(
  props: ServerSkillLimitOptions & {
    serverId: string;
    disabled: boolean;
    menuMount: HTMLElement | undefined;
    run: RunServerSettingAction;
  },
) {
  const { t } = useText();
  const calls = (): HostSkillLimitCalls => props.calls ?? window.openbot.hostAdmin;
  const { settings, loadError, save } = createSetting({
    serverId: () => props.serverId,
    read: (serverId) => calls().getAgentSkillLimit(serverId),
    loadFailed: () => t("server.settings.skillLimitLoadFailed"),
    run: (key, action) => props.run(key, action),
  });

  const choice = () => {
    const current = settings();
    return current && { value: current.limit, choices: current.choices };
  };

  return (
    <ServerChoiceSetting
      labelId="server-settings-skill-limit-label"
      title={t("server.settings.skillLimit")}
      description={loadError() ?? t("server.settings.skillLimitDescription")}
      setting={choice()}
      label={String}
      disabled={props.disabled}
      menuMount={props.menuMount}
      onChoose={(limit) => save("skillLimit", (serverId) => calls().setAgentSkillLimit(limit, serverId))}
    />
  );
}
