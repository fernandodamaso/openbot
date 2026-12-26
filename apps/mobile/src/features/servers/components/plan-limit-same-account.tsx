import { Typography } from "heroui-native";

export function PlanLimitSameAccount({ text }: { text: string | null }) {
  return text ? (
    <Typography type="body-xs" className="text-grouped-secondary">
      {text}
    </Typography>
  ) : null;
}
