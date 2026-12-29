import type { AppTranslate } from "@openbot/i18n";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { dialog, shell } from "electron";

const logger = createOpenBotLogger("missing-data");
const GUIDE_URL =
  "https://github.com/openbot-hub/openbot/blob/main/docs/TROUBLESHOOTING.md#openbot-shows-setup-again-or-your-agents-are-missing";

export class MissingDataQuit extends Error {}

export function takeMissingDataTest(environment: NodeJS.ProcessEnv, isPackaged: boolean): boolean {
  const value = environment.OPENBOT_E2E_ASK_MISSING_DATA;
  delete environment.OPENBOT_E2E_ASK_MISSING_DATA;
  return !isPackaged && value === "1";
}

export async function askToStartWithoutData(translate: AppTranslate): Promise<void> {
  for (;;) {
    const { response } = await dialog.showMessageBox({
      type: "warning",
      message: translate("startup.missingDataTitle"),
      detail: translate("startup.missingDataBody"),
      buttons: [
        translate("startup.missingDataStart"),
        translate("startup.newerDataGuide"),
        translate("startup.newerDataQuit"),
      ],
      defaultId: 2,
      cancelId: 2,
      noLink: true,
    });
    if (response === 0) return;
    if (response !== 1) throw new MissingDataQuit("The user quit because the data file is missing.");
    await shell
      .openExternal(GUIDE_URL)
      .catch((error: unknown) => logger.warn("Could not open the guide.", toLogValue(error)));
  }
}
