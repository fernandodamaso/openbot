import type { HostAgentMemoryLimit, OpenBotDesktopApi } from "@openbot/contracts/ipc";
import { useText } from "@openbot/ui/text";
import { ServerChoiceSetting } from "./ServerChoiceSetting";
import { defineServerSettingStore, type RunServerSettingAction } from "./server-setting-store";

export type HostMemoryLimitCalls = Pick<OpenBotDesktopApi["hostAdmin"], "getAgentMemoryLimit" | "setAgentMemoryLimit">;

export interface ServerMemoryLimitOptions {
  calls?: HostMemoryLimitCalls;
}

const createSetting = defineServerSettingStore<HostAgentMemoryLimit>();

export function ServerMemoryLimitSetting(
  props: ServerMemoryLimitOptions & {
    serverId: string;
    disabled: boolean;
    menuMount: HTMLElement | undefined;
    run: RunServerSettingAction;
  },
) {
  const { t } = useText();
  const calls = (): HostMemoryLimitCalls => props.calls ?? window.openbot.hostAdmin;
  const { settings, loadError, save } = createSetting({
    serverId: () => props.serverId,
    read: (serverId) => calls().getAgentMemoryLimit(serverId),
    loadFailed: () => t("server.settings.memoryLimitLoadFailed"),
    run: (key, action) => props.run(key, action),
  });

  const choice = () => {
    const current = settings();
    return current && { value: current.limit, choices: current.choices };
  };

  return (
    <ServerChoiceSetting
      labelId="server-settings-memory-limit-label"
      title={t("server.settings.memoryLimit")}
      description={loadError() ?? t("server.settings.memoryLimitDescription")}
      setting={choice()}
      label={String}
      disabled={props.disabled}
      menuMount={props.menuMount}
      onChoose={(limit) => save("memoryLimit", (serverId) => calls().setAgentMemoryLimit(limit, serverId))}
    />
  );
}
