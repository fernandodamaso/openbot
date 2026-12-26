import { Typography } from "heroui-native";
import { serverStatusLabel, showsOnline } from "@/features/workspace/model/server-status";
import type { MobileServer } from "@/features/workspace/model/workspace-types";
import { useText } from "@/shared/lib/text";

export function ServerStatusLabel({ server }: { server: MobileServer }) {
  const { t } = useText();
  const label = serverStatusLabel(server, t);
  return (
    <Typography.Paragraph
      accessibilityLabel={`${server.name}: ${label}`}
      accessibilityLiveRegion="polite"
      className={
        showsOnline(server)
          ? "text-success-text"
          : server.state === "error"
            ? "text-danger-text"
            : "text-grouped-secondary"
      }
    >
      {label}
    </Typography.Paragraph>
  );
}
