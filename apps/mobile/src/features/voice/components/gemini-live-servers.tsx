import type { MobileTextKey } from "@openbot/i18n/mobile";
import { useQuery } from "@tanstack/react-query";
import { Typography } from "heroui-native";
import { SettingsRow } from "@/features/settings/components/settings-content";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import type { MobileServer } from "@/features/workspace/model/workspace-types";
import { useText } from "@/shared/lib/text";

export function GeminiLiveServerRows() {
  const servers = useMobileWorkspaceSelector((current) => current.servers);
  return servers.map((server) => <GeminiLiveServerRow key={server.id} server={server} />);
}

function GeminiLiveServerRow({ server }: { server: MobileServer }) {
  const { t } = useText();
  const workspace = useMobileWorkspaceReader();
  const online = server.state === "online";
  const supported = useMobileWorkspaceSelector((current) => online && current.canUseGeminiLive(server.id));
  const status = useQuery({
    queryKey: queryKeys.geminiLiveStatus(server.id),
    queryFn: () => workspace().loadGeminiLiveStatus(server.id),
    enabled: supported,
  });
  const key: MobileTextKey = !online
    ? "mobile.settings.voice.gptLive.status.offline"
    : !supported
      ? "mobile.settings.voice.gptLive.status.update"
      : !status.data
        ? "mobile.settings.voice.gptLive.status.supported"
        : status.data.available
          ? "mobile.settings.voice.gptLive.status.ready"
          : "mobile.settings.voice.geminiLive.status.key";
  return (
    <SettingsRow supportingText={t(key)}>
      <Typography.Paragraph numberOfLines={1}>{server.name}</Typography.Paragraph>
    </SettingsRow>
  );
}
