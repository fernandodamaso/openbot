import { Share } from "react-native";
import { supportLog, supportLogValue } from "@/features/support/model/support-log";
import { isIOS } from "@/shared/lib/platform";

export const DOWNLOAD_URL = "https://openbot.run/download";

export async function shareDownloadLink(): Promise<"succeeded" | "cancelled" | "failed"> {
  try {
    const shared = await Share.share(isIOS ? { url: DOWNLOAD_URL } : { message: DOWNLOAD_URL });
    return shared.action === Share.dismissedAction ? "cancelled" : "succeeded";
  } catch (error) {
    supportLog.add("warn", "app", `Share sheet not opened: ${supportLogValue(error)}`);
    return "failed";
  }
}

export function shareOpenBot(): void {
  void shareDownloadLink();
}
