import type { HostMemoryReview, OpenBotDesktopApi } from "@openbot/contracts/ipc";
import { useText } from "@openbot/ui/text";
import { ServerChoiceSetting } from "./ServerChoiceSetting";
import { defineServerSettingStore, type RunServerSettingAction } from "./server-setting-store";

export type HostMemoryReviewCalls = Pick<OpenBotDesktopApi["hostAdmin"], "getMemoryReview" | "setMemoryReview">;

export interface ServerMemoryReviewOptions {
  calls?: HostMemoryReviewCalls;
}

const createSetting = defineServerSettingStore<HostMemoryReview>();

export function ServerMemoryReviewSetting(
  props: ServerMemoryReviewOptions & {
    serverId: string;
    disabled: boolean;
    menuMount: HTMLElement | undefined;
    run: RunServerSettingAction;
  },
) {
  const { t } = useText();
  const calls = (): HostMemoryReviewCalls => props.calls ?? window.openbot.hostAdmin;
  const { settings, loadError, save } = createSetting({
    serverId: () => props.serverId,
    read: (serverId) => calls().getMemoryReview(serverId),
    loadFailed: () => t("server.settings.memoryReviewLoadFailed"),
    run: (key, action) => props.run(key, action),
  });

  const label = (interval: number) =>
    interval === 0 ? t("server.settings.memoryReviewOff") : t("server.settings.memoryReviewTurns", { count: interval });

  const choice = () => {
    const current = settings();
    return current && { value: current.interval, choices: current.choices };
  };

  return (
    <ServerChoiceSetting
      labelId="server-settings-memory-review-label"
      title={t("server.settings.memoryReview")}
      description={loadError() ?? t("server.settings.memoryReviewDescription")}
      setting={choice()}
      label={label}
      disabled={props.disabled}
      menuMount={props.menuMount}
      onChoose={(interval) => save("memoryReview", (serverId) => calls().setMemoryReview(interval, serverId))}
    />
  );
}
