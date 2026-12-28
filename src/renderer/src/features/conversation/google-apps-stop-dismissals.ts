import { createDismissalStore } from "./dismissal-store";

const { dismissals, save } = createDismissalStore("openbot:google-apps-stop-dismissals:v1", 100);

export function googleAppsStopDismissed(messageId: string): boolean {
  return dismissals().includes(messageId);
}

export function dismissGoogleAppsStop(messageId: string): void {
  save([...dismissals().filter((id) => id !== messageId), messageId]);
}
