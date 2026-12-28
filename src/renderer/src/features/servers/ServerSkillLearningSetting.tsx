import { type HostSkillLearning, isSkillLearningMode, type OpenBotDesktopApi } from "@openbot/contracts/ipc";
import { useText } from "@openbot/ui/text";
import { ServerChoiceSetting } from "./ServerChoiceSetting";
import { defineServerSettingStore, type RunServerSettingAction } from "./server-setting-store";

export type HostSkillLearningCalls = Pick<OpenBotDesktopApi["hostAdmin"], "getSkillLearning" | "setSkillLearning">;

export interface ServerSkillLearningOptions {
  calls?: HostSkillLearningCalls;
}

const createSetting = defineServerSettingStore<HostSkillLearning>();

export function ServerSkillLearningSetting(
  props: ServerSkillLearningOptions & {
    serverId: string;
    disabled: boolean;
    menuMount: HTMLElement | undefined;
    run: RunServerSettingAction;
  },
) {
  const { t } = useText();
  const calls = (): HostSkillLearningCalls => props.calls ?? window.openbot.hostAdmin;
  const { settings, loadError, save } = createSetting({
    serverId: () => props.serverId,
    read: (serverId) => calls().getSkillLearning(serverId),
    loadFailed: () => t("server.settings.skillLearningLoadFailed"),
    run: (key, action) => props.run(key, action),
  });

  function label(mode: string): string {
    if (!isSkillLearningMode(mode)) return mode;
    if (mode === "automatic") return t("server.settings.skillLearningAutomatic");
    if (mode === "ask") return t("server.settings.skillLearningAsk");
    return t("server.settings.skillLearningOff");
  }

  const choice = () => {
    const current = settings();
    return current && { value: current.mode, choices: current.choices };
  };

  return (
    <ServerChoiceSetting
      labelId="server-settings-skill-learning-label"
      title={t("server.settings.skillLearning")}
      description={loadError() ?? t("server.settings.skillLearningDescription")}
      setting={choice()}
      label={label}
      disabled={props.disabled}
      menuMount={props.menuMount}
      onChoose={(mode) => save("skillLearning", (serverId) => calls().setSkillLearning(mode, serverId))}
    />
  );
}
