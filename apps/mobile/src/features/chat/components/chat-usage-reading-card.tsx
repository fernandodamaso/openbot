import type { UsageReading } from "@openbot/contracts/ipc";
import { Typography } from "heroui-native";
import { useMemo } from "react";
import { View } from "react-native";
import { PlanLimitDetails } from "@/features/servers/components/plan-limits-summary";
import { planLimitAccountRows, usePlanLimits } from "@/features/servers/model/plan-limits";
import { useText } from "@/shared/lib/text";
import { useChatCardSurface } from "./chat-bubble-fill";

export function ChatUsageReadingCard({ serverId, usage }: { serverId: string; usage: UsageReading }) {
  const { t } = useText();
  const card = useChatCardSurface();
  const { accounts } = usePlanLimits(serverId, { poll: false });
  const rows = useMemo(() => planLimitAccountRows(usage, accounts, { kind: "saved" }), [usage, accounts]);
  return (
    <View className={`w-full max-w-[92%] gap-4 self-start rounded-[20px] ${card.fillClass} p-4`} style={card.style}>
      <Typography weight="medium">{t("mobile.server.planLimits.title")}</Typography>
      {rows.map((row) => (
        <PlanLimitDetails key={`${row.provider}-${row.accountId ?? ""}`} row={row} accounts={accounts} />
      ))}
      {usage.accountsLeftOut ? (
        <Typography type="body-xs" className="text-grouped-secondary">
          {t("mobile.server.planLimits.accountsLeftOut")}
        </Typography>
      ) : null}
    </View>
  );
}
