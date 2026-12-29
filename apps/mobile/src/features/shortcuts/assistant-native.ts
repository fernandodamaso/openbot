import { type NativeModule, requireOptionalNativeModule } from "expo";
import { layoutPreview } from "@/shared/lib/expo-go";
import { pendingNavigation } from "@/shared/lib/pending-navigation";
import { isAndroid } from "@/shared/lib/platform";

export interface AssistantRequest {
  gesture: string;
}

interface AssistantScreenshot {
  base64: string;
  size: number;
  width: number;
  height: number;
}

declare class AssistantModule extends NativeModule<{
  onAssistantOpen: (request: AssistantRequest) => void;
}> {
  readonly supported: boolean;
  status(): "active" | "selected" | "other";
  openSettings(): Promise<boolean>;
  takeGesture(id: string): boolean;
  panelVisible(): boolean;
  panelActive(id: string): boolean;
  preferences(): { panel: boolean; screenshot: boolean };
  configure(panel: boolean, screenshot: boolean): void;
  screenshot(id: string): Promise<AssistantScreenshot | null>;
  closePanel(id: string, open: boolean): Promise<void>;
}

const native = requireOptionalNativeModule<AssistantModule>("OpenBotAssistant");
export const assistant = native?.supported ? native : null;

type AssistantSettingsDevice = Pick<AssistantModule, "status" | "openSettings" | "preferences" | "configure">;

function previewAssistant(): AssistantSettingsDevice {
  let preferences = { panel: true, screenshot: false };
  return {
    status: () => "active",
    openSettings: async () => false,
    preferences: () => preferences,
    configure: (panel, screenshot) => {
      preferences = { panel, screenshot };
    },
  };
}

export const assistantSettings: AssistantSettingsDevice | null =
  assistant ?? (layoutPreview && isAndroid ? previewAssistant() : null);
export const assistantNavigation = pendingNavigation<AssistantRequest>();

export function installAssistant(): void {
  assistant?.addListener("onAssistantOpen", assistantNavigation.receive);
}
